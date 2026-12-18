import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NODE, COMMON, WRAPPER, BFF, discover, lockPath } from './policy.mjs';
import { overlap, plan } from './evidence.mjs';
import { apply, snapshot, validate } from './worktree.mjs';
import { auditDocument } from './diff-policy.mjs';

const repo = 'example/samples', sha = 'a'.repeat(40);
const consumer = '1-Authentication/1-sign-in/App/package.json', target = '../../../Common/msal-node-wrapper';
const dist = 'sha512-' + Buffer.alloc(64, 42).toString('base64');
const tagCommit = v => Buffer.from(v).toString('hex').padEnd(40, '0');
const content = obj => Buffer.from(JSON.stringify(obj)).toString('base64');
const item = (name, v, common = v) => ({
    version: v, resolved: `https://registry.npmjs.org/${name}/-/${name.split('/')[1]}-${v}.tgz`,
    integrity: dist, license: 'MIT', ...(name === NODE && { dependencies: { [COMMON]: common, jsonwebtoken: '^9.0.0' } }),
    engines: { node: '>=20' },
});
function fixture() {
    const docs = {};
    for (const [file, deps] of [[WRAPPER, { [NODE]: '1.0.0', [COMMON]: '1.0.0' }], [BFF, { [NODE]: '^1.0.0' }],
        [consumer, { 'msal-node-wrapper': 'file:' + target }]]) {
        docs[file] = { dependencies: deps, engines: { node: '>=20' } };
        docs[lockPath(file)] = { lockfileVersion: 3, packages: { '': { dependencies: { ...deps } } } };
        const packages = docs[lockPath(file)].packages;
        const prefix = file === consumer ? target + '/' : '';
        for (const name of [NODE, COMMON]) packages[prefix + 'node_modules/' + name] = item(name, '1.0.0');
        packages[prefix + 'node_modules/jsonwebtoken'] = { version: '9.0.2' };
        if (file === consumer) {
            packages['node_modules/msal-node-wrapper'] = { link: true, resolved: target };
            packages[target] = structuredClone(docs[WRAPPER]);
        }
    }
    return docs;
}
function feed(latest = '2.0.0', mutate = () => {}) {
    return async function read(url) {
        const { hostname, pathname } = new URL(url);
        const slug = pathname.includes('msal-common') ? 'msal-common' : 'msal-node';
        const name = '@azure/' + slug;
        const tag = pathname.split('/').pop();
        let response;
        if (hostname === 'registry.npmjs.org') {
            const v = tag === 'latest' ? latest : tag;
            const { resolved, integrity, ...fields } = item(name, v);
            response = { ...fields, name, dist: { tarball: resolved, integrity, shasum: 'b'.repeat(40) },
                repository: { url: 'git+https://github.com/AzureAD/microsoft-authentication-library-for-js.git' } };
        } else if (pathname.includes('/releases/tags/')) {
            response = { tag_name: tag, draft: false, prerelease: false, published_at: '2025-01-01T00:00:00Z',
                html_url: `https://github.com/AzureAD/microsoft-authentication-library-for-js/releases/tag/${tag}` };
        } else if (pathname.includes('/commits/')) response = { sha: tagCommit(tag.split('-v')[1]) };
        else if (pathname.includes('/contents/')) {
            const ref = new URL(url).searchParams.get('ref');
            const v = ref === 'c'.repeat(40) ? latest : Buffer.from(ref, 'hex').toString().replace(/\0+$/, '');
            response = { type: 'file', path: `lib/${slug}/package.json`, encoding: 'base64',
                content: content({ name, version: v, engines: { node: '>=20' } }) };
        }
        else if (pathname.endsWith('/pulls')) response = [];
        else throw Error(`Unexpected request: ${url}`);
        mutate(url, response);
        return response;
    };
}
const run = (docs, read) => plan(docs, sha, repo, read);

test('real inventory: wrapper/node+common, BFF/node, four directory links; no tarball or browser identity updates', async () => {
    const { documents } = snapshot();
    const { direct, linked } = discover(documents);
    assert.deepEqual(direct.map(x => `${x.manifest}:${x.name}`).sort(),
        [`${WRAPPER}:${NODE}`, `${WRAPPER}:${COMMON}`, `${BFF}:${NODE}`].sort());
    assert.equal(linked.length, 4);
    assert.ok(linked.every(l => !l.manifest.includes('Deployment') && !l.manifest.includes('/client/')));
    const synthetic = await run(documents, feed('99.0.0'));
    assert.equal(synthetic.status, 'update', synthetic.reason);
    assert.equal(synthetic.files.length, 8);
});

test('no-op uses locked version rather than treating a semver range as an exact version', async () => {
    assert.equal((await run(fixture(), feed('1.0.0'))).status, 'skip');
});
test('only a latest release 404 retries once with the preceding stable npm version', async () => {
    const latest = '2.0.0', previous = '1.10.0';
    const read = (status, missingPrevious = false) => async url => {
        if (url.includes('/releases/tags/') && (url.endsWith(latest) || missingPrevious)) {
            throw Object.assign(Error(`release HTTP ${status}`), { status });
        }
        if (url.startsWith('https://registry.npmjs.org/') && !new URL(url).pathname.slice(1).includes('/')) {
            return { name: decodeURIComponent(new URL(url).pathname.slice(1)), 'dist-tags': { latest },
                versions: { '1.9.9': {}, '1.99.0-beta.1': {}, '3.0.0': {}, [latest]: {}, [previous]: {} } };
        }
        return feed(latest)(url);
    };
    const result = await run(fixture(), read(404));
    assert.equal(result.status, 'update', result.reason);
    for (const name of [NODE, COMMON]) {
        assert.equal(result.evidence.latest[name], previous);
        assert.match(result.evidence.releases[`${name}@${previous}`].fallback, /2\.0\.0.*404/);
    }
    assert.match((await run(fixture(), read(404, true))).reason, /previous stable 1\.10\.0: release HTTP 404/);
    assert.equal((await run(fixture(), read(403))).reason, 'release HTTP 403');
});
test('prefers immutable npm gitHead; falls back to the verified tag SHA only if gitHead is absent', async () => {
    const npmSha = 'c'.repeat(40);
    const read = feed('2.0.0', (_, obj) => { if (obj.name === NODE) obj.gitHead = npmSha; });
    const result = await run(fixture(), read);
    assert.equal(result.status, 'update', result.reason);
    for (const [name, selected, sourceRef] of [[NODE, npmSha, 'npm.gitHead'], [COMMON, tagCommit('2.0.0'), 'release-tag']]) {
        const evidence = result.evidence.releases[`${name}@2.0.0`];
        assert.ok(evidence.source.endsWith(`/blob/${selected}/lib/${name.split('/')[1]}/package.json`));
        assert.equal(evidence.sourceRef, sourceRef);
    }
});
test('blocks mismatched or unavailable immutable source evidence, without falling back from invalid npm gitHead', async () => {
    for (const patch of [{ name: NODE }, { version: '16.17.0' }, { engines: { node: '>=22' } }, { engines: undefined }]) {
        const result = await run(fixture(), feed('16.18.0', (url, obj) => {
            if (url.includes('/contents/lib/msal-common/')) {
                obj.content = content({ name: COMMON, version: '16.18.0', engines: { node: '>=20' }, ...patch });
            }
        }));
        assert.equal(result.status, 'blocked');
        assert.match(result.reason, /Source manifest name\/version\/engines mismatch/);
    }
    const invalid = await run(fixture(), feed('2.0.0', (_, obj) => { if (obj.dist) obj.gitHead = 'main'; }));
    assert.equal(invalid.status, 'blocked');
    assert.match(invalid.reason, /Invalid source SHA/);
    const read = feed('2.0.0', (_, obj) => { if (obj.dist) obj.gitHead = 'c'.repeat(40); });
    const missing = await run(fixture(), url => url.endsWith(`?ref=${'c'.repeat(40)}`) ? Promise.reject(Error('missing blob')) : read(url));
    assert.equal(missing.status, 'blocked');
    assert.match(missing.reason, /missing blob/);
});
test('accepts a verified direct post-release version stamp, not an unrelated descendant or source edit', async () => {
    const child = 'd'.repeat(40), parent = tagCommit('2.0.0');
    const baseline = feed('2.0.0', (url, obj) => {
        if (obj.tag_name) obj.target_commitish = 'dev';
        if (url.includes('/contents/lib/msal-common/')) obj.content = content({
            name: COMMON, version: url.endsWith(child) ? '2.0.0' : '1.0.0', engines: { node: '>=20' },
        });
    });
    const read = mode => async url => {
        if (url.includes('/commits?')) return [{ sha: child, parents: [{ sha: mode === 'wrong-parent' ? child : parent }],
            commit: { message: 'Post-release PR (#42)' } }];
        if (url.includes('/compare/')) return { status: 'ahead', ahead_by: 1, files: [
            { filename: 'lib/msal-common/package.json', status: 'modified' },
            { filename: 'lib/msal-common/src/packageMetadata.ts', status: 'modified', additions: 1, deletions: 1,
                patch: '-export const version = "1.0.0";\n+export const version = "2.0.0";' },
            ...(mode === 'code-change' ? [{ filename: 'lib/msal-common/src/client.ts', status: 'modified' }] : []),
        ] };
        return baseline(url);
    };
    const ok = await run(fixture(), read('stamp'));
    assert.equal(ok.status, 'update', ok.reason);
    const record = ok.evidence.releases[`${COMMON}@2.0.0`];
    assert.equal(record.tagCommit, parent);
    assert.equal(record.sourceRef, 'post-release-stamp');
    assert.ok(record.source.includes(child));
    for (const mode of ['wrong-parent','code-change']) assert.equal((await run(fixture(), read(mode))).status, 'blocked');
});
test('a different exact transitive common release requires its own upstream evidence and wrapper nested record', async () => {
    const read = feed('2.1.0', (_, obj) => { if (obj.name === NODE) obj.dependencies[COMMON] = '2.0.0'; });
    const result = await run(fixture(), read);
    assert.equal(result.status, 'update', result.reason);
    assert.ok(result.evidence.releases[`${COMMON}@2.0.0`].release.endsWith('msal-common-v2.0.0'));
    const lacking = await run(fixture(), url => url.endsWith('msal-common-v2.0.0') ? Promise.reject(Error('missing release')) : read(url));
    assert.equal(lacking.status, 'blocked');
});
test('unavailable feed, missing stable release, wrong source/artifact, runtime drop and peer mismatch block', async () => {
    for (const mutate of [
        () => { throw Error('unavailable'); },
        (url, obj) => { if (url.includes('/releases/')) obj.prerelease = true; },
        (url, obj) => { if (url.includes('/commits/')) obj.sha = ''; },
        (_, obj) => { if (obj.repository) obj.repository.url = 'https://example.com'; },
        (_, obj) => { if (obj.dist) obj.dist.integrity = 'sha512-wrong'; },
        (_, obj) => { if (obj.engines) obj.engines.node = '>=20.1.0'; },
        (_, obj) => { if (obj.dist) obj.peerDependencies = { jsonwebtoken: '^8.0.0' }; },
        (_, obj) => { if (obj.dist) obj.version = '2.0.0-beta.1'; },
    ]) assert.equal((await run(fixture(), feed('2.0.0', mutate))).status, 'blocked');
    const docs = fixture();
    docs[lockPath(consumer)].packages[target].dependencies[NODE] = '0.1.0';
    assert.match((await run(docs, feed())).reason, /Linked wrapper metadata differs/);
});
test('overlap follows all pages and previous filenames; unknown results block', async () => {
    const read = async url => {
        if (url.includes('state=open')) return [{ number: 7, title: 'Unrelated title', head: { ref: 'branch' } }];
        if (url.includes('page=100&page=1')) return Array.from({ length: 100 }, () => ({ filename: 'unrelated' }));
        return [{ filename: 'renamed', previous_filename: lockPath(consumer), status: 'renamed' }];
    };
    assert.equal(await overlap(repo, [lockPath(consumer)], read), 7);
    const withPR = await run(fixture(), url => url.includes('/pulls') ? read(url) : feed()(url));
    assert.equal(withPR.status, 'skip');
    assert.equal(withPR.overlappingPR, 7);
    assert.equal((await run(fixture(), url => url.includes('/pulls') ? Promise.reject(Error('rate limit')) : feed()(url))).status, 'blocked');
});

test('implementation and independent validation: exact content, wrapper snapshots, staged/unstaged/untracked boundaries', async () => {
    const original = process.cwd();
    const folder = mkdtempSync(resolve('.maintenance-test-'));
    try {
        process.chdir(folder);
        const git = (...args) => execFileSync('git', args, { stdio: 'pipe' });
        git('init', '-q');
        git('config', 'core.autocrlf', 'false');
        for (const [f, data] of Object.entries(fixture())) {
            mkdirSync(dirname(f), { recursive: true });
            writeFileSync(f, JSON.stringify(data, null, 2) + '\n');
        }
        git('add', '.');
        git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false',
            'commit', '-qm', 'fixture');
        const base = snapshot();
        const official = await plan(base.documents, base.baseSha, repo, feed());
        assert.equal(official.status, 'update', official.reason);
        apply(base, official, 'plan.json');
        const independent = await plan(base.documents, base.baseSha, repo, feed(), false);
        const verify = () => validate(base, official, independent, 'plan.json');
        verify();
        assert.equal(JSON.parse(readFileSync(BFF)).dependencies[NODE], '^2.0.0');
        const linked = JSON.parse(readFileSync(lockPath(consumer))).packages;
        assert.equal(linked[target].dependencies[NODE], '2.0.0');
        assert.equal(linked[`${target}/node_modules/${NODE}`].version, '2.0.0');
        const badLock = JSON.parse(readFileSync(lockPath(BFF)));
        badLock.packages['node_modules/jsonwebtoken'].version = '9.0.3';
        assert.throws(() => auditDocument(lockPath(BFF), badLock, base.documents, independent), /Out-of-scope/);
        const good = readFileSync(WRAPPER);
        writeFileSync(WRAPPER, JSON.stringify({ ...JSON.parse(good), scripts: { postinstall: 'unexpected' } }));
        assert.throws(verify, /Unexpected candidate content/);
        git('add', WRAPPER);
        writeFileSync(WRAPPER, good);
        assert.throws(verify, /Unexpected candidate content/);
        git('add', WRAPPER);
        writeFileSync('unexpected', '');
        assert.throws(verify, /Untracked/);
        rmSync('unexpected');
        verify();
        const forged = structuredClone(official);
        forged.evidence.releases[`${NODE}@2.0.0`].release = 'https://example.invalid';
        assert.throws(() => validate(base, forged, independent, 'plan.json'), /independently verified/);
    } finally {
        process.chdir(original);
        rmSync(folder, { recursive: true, force: true });
    }
});
