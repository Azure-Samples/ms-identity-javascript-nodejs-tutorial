import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { identity, main, review } from './live-gate.mjs';

const repo = 'LabFork/ms-identity-javascript-nodejs-tutorial', sha = 'a'.repeat(40);
const pr = { number: 12, state: 'open', draft: false, base: { ref: 'main', repo: {full_name: repo} },
    head: { sha, repo: {full_name: repo} }, user: {login: 'author'} };
const approved = { user: {login: 'Reviewer'}, state: 'APPROVED', commit_id: sha };

test('bind only the open, same-repo, exact-head PR targeting main', () => {
    identity(pr, repo, sha, '12');
    for (const delta of [{ draft: true }, {state: 'closed'}, { number: 13 },
        {base: {...pr.base, ref: 'other'}}, {head: {...pr.head, sha: 'b'.repeat(40)}},
        {head: {...pr.head, repo: {full_name: 'Other/sample'}}}]) {
        assert.throws(() => identity({...pr, ...delta}, repo, sha, '12'));
    }
});
test('terminal reporter posts only complete success as green to the originally bound SHA', async t => {
    // Generated in memory; no installation, credentials, or network access.
    const key = generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey.export({type: 'pkcs8', format: 'pem'});
    const fixture = { REVIEWED_SHA: sha, PR_NUMBER: '12', BUILD_REPOSITORY_NAME: repo,
        BUILD_SOURCEBRANCH: 'refs/heads/main', BUILD_REASON: 'Manual', STATUS_APP_ID: '123',
        STATUS_APP_KEY_BASE64: Buffer.from(key).toString('base64'), SYSTEM_COLLECTIONURI: 'https://ado.example/',
        SYSTEM_TEAMPROJECTID: 'lab', BUILD_BUILDID: '7', LIVE_RESULT: '' };
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        const path = new URL(url).pathname;
        if (path === `/repos/${repo}/installation`) return Response.json({id: 42});
        if (path === '/app/installations/42/access_tokens') {
            assert.deepEqual(JSON.parse(opts.body), {repositories: [repo.split('/')[1]], permissions: {statuses: 'write'}});
            return Response.json({token: 'fixture'});
        }
        assert.equal(path, `/repos/${repo}/statuses/${sha}`);
        const body = JSON.parse(opts.body);
        assert.equal(body.context, 'maintenance/protected-live');
        assert.equal(body.target_url, 'https://ado.example/lab/_build/results?buildId=7');
        sent.push(body.state);
        return Response.json(body);
    });
    for (const result of ['Succeeded', 'SucceededWithIssues', 'Failed', 'Canceled', 'Skipped', '']) {
        await main('finish', {...fixture, LIVE_RESULT: result});
    }
    assert.deepEqual(sent, ['success', 'failure', 'failure', 'failure', 'failure', 'failure']);
});
test('require current exact-commit owner approval, not a stale, self, or superseded review', () => {
    review([approved], pr, sha, ['reviewer']);
    for (const entries of [[], [{...approved, commit_id: 'b'.repeat(40)}],
        [{...approved, user: {login: 'author'}}], [{...approved, user: {login: 'stranger'}}],
        [approved, {...approved, state: 'DISMISSED'}], [approved, {...approved, user: {login: 'other'}, state: 'CHANGES_REQUESTED'}]]) {
        assert.throws(() => review(entries, pr, sha, ['reviewer', 'author']));
    }
});
