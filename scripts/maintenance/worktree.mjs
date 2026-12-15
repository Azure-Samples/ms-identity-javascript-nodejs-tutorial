import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { check, lockPath, project } from './policy.mjs';
import { auditDocument } from './diff-policy.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const zero = text => text.split('\0').filter(Boolean);
export const head = () => git('rev-parse', 'HEAD').trim();
export function snapshot() {
    check(!git('rev-parse', '--show-prefix').trim(), 'Run the CLI at the repository root');
    const baseSha = head();
    const entries = zero(git('ls-tree', '-r', '-z', baseSha)).map(s => s.split('\t'));
    const tree = new Map(entries.map(([meta, path]) => [path, meta]));
    const manifests = [...tree.keys()].filter(f => /^(?:[1-9]\d*-|Common\/).*\/package\.json$/.test(f));
    const documents = {}, texts = {};
    for (const file of manifests.flatMap(f => [f, lockPath(f)])) {
        check(/^[A-Za-z0-9._/-]+$/.test(file) && tree.get(file)?.startsWith('100644 blob '),
            `Expected regular tracked file: ${file}`);
        const text = git('show', `${baseSha}:${file}`);
        texts[file] = text;
        documents[file] = JSON.parse(text);
    }
    return { baseSha, texts, documents };
}
function render(text, before, after) {
    const indent = /\n([ \t]+)"/.exec(text)?.[1];
    check(indent, 'Unsupported baseline JSON format');
    const body = JSON.stringify(before, null, indent);
    check(text.trimEnd() === body, 'Cannot preserve baseline formatting; manual review required');
    return JSON.stringify(after, null, indent) + text.slice(body.length);
}
export function expected(base, candidate) {
    check(candidate.status === 'update' && candidate.schema === 1 && base.baseSha === candidate.baseSha,
        'Expected update plan for current HEAD');
    const { latest, releases } = candidate.evidence;
    const { next, files, updates } = project(base.documents, latest, releases);
    check(files.length && isDeepStrictEqual(files, candidate.files) && isDeepStrictEqual(updates, candidate.updates),
        'Plan file list or update operations differ from baseline policy');
    return Object.fromEntries(files.map(f => [f, render(base.texts[f], base.documents[f], next[f])]));
}
function safeFile(file) {
    const absolute = resolve(file);
    check(lstatSync(absolute).isFile() && realpathSync(absolute) === resolve(realpathSync('.'), file),
        `Unsafe candidate path: ${file}`);
}
function extraFiles(planFile) {
    const plan = relative(resolve('.'), resolve(planFile)).split(sep).join('/');
    return zero(git('ls-files', '--others', '--exclude-standard', '-z'))
        .filter(f => !(f === 'plan.json' && f === plan));
}
export function apply(base, candidate, planFile) {
    const files = expected(base, candidate);
    check(!git('diff', '--name-only', 'HEAD').trim() && !extraFiles(planFile).length, 'Apply needs a clean worktree');
    for (const f of Object.keys(files)) safeFile(f);
    for (const [f, text] of Object.entries(files)) writeFileSync(f, text);
}

export function validate(base, candidate, independentlyPlanned, planFile) {
    check(independentlyPlanned.status === 'update', `Independent plan: ${independentlyPlanned.reason}`);
    check(isDeepStrictEqual(candidate, independentlyPlanned), 'Plan does not match independently verified evidence');
    const files = expected(base, independentlyPlanned);
    check(!extraFiles(planFile).length, 'Untracked files outside candidate');
    // Validate the effective diff AND the index; a hidden staged change must not be published.
    for (const cached of [false, true]) {
        const fields = zero(git('diff', ...(cached ? ['--cached'] : []), '--raw', '--no-renames', '-z', 'HEAD'));
        const changed = [];
        for (let i = 0; i < fields.length; i += 2) {
            const meta = fields[i], f = fields[i + 1];
            check(/^:100644 100644 [a-f0-9]+ [a-f0-9]+ M$/.test(meta) && Object.hasOwn(files, f),
                `Unexpected diff operation: ${meta} ${f}`);
            safeFile(f);
            const text = cached ? git('show', `:${f}`) : readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
            check(text === files[f], `Unexpected candidate content: ${f}`);
            auditDocument(f, JSON.parse(text), base.documents, independentlyPlanned);
            changed.push(f);
        }
        if (!cached) check(isDeepStrictEqual(changed.sort(), Object.keys(files).sort()), 'Incomplete candidate diff');
    }
}
