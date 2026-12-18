import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { check } from './policy.mjs';
import { plan } from './evidence.mjs';
import { apply, snapshot, validate } from './worktree.mjs';

try {
    const command = process.argv[2];
    check(['plan','apply','validate'].includes(command) && process.argv.length === 3, 'Usage: node scripts/maintenance/cli.mjs plan|apply|validate');
    const configured = process.env.MAINTENANCE_PLAN || 'plan.json';
    const file = resolve(realpathSync(dirname(resolve(configured))), basename(configured));
    const rel = relative(realpathSync('.'), file);
    check(rel === 'plan.json' || rel.startsWith(`..${sep}`) || resolve(rel) === rel,
        'Use untracked plan.json or a MAINTENANCE_PLAN outside the worktree');
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (info) check(info.isFile() && info.nlink === 1, 'Expected a regular plan file');
    if (rel === 'plan.json') check(!execFileSync('git', ['ls-files', '--', 'plan.json']).length, 'plan.json must be untracked');
    const base = snapshot();
    const repo = process.env.GITHUB_REPOSITORY;
    if (command === 'plan') {
        const result = await plan(base.documents, base.baseSha, repo);
        writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
        console.log(`${result.status}: ${result.reason}`);
    } else {
        const candidate = JSON.parse(readFileSync(file, 'utf8'));
        check(candidate.repository === repo && candidate.status === 'update', 'Plan repository/status mismatch');
        if (command === 'apply') apply(base, candidate, file);
        else validate(base, candidate, await plan(base.documents, base.baseSha, repo, undefined, false), file);
        console.log(`${command}: verified ${candidate.files.length} paths against ${base.baseSha}`);
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
