import { sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const api = 'https://api.github.com';
const context = 'maintenance/protected-live';
function check(ok, reason) { if (!ok) throw new Error(reason); }
export function identity(pr, repo, sha, number) {
    check(/^[A-Za-z0-9][A-Za-z0-9-]*\/ms-identity-javascript-nodejs-tutorial$/i.test(repo), 'Unexpected repository');
    check(/^[0-9a-f]{40}$/.test(sha) && /^[1-9]\d*$/.test(number), 'Invalid PR number or SHA');
    check(pr.number === Number(number) && pr.state === 'open' && !pr.draft &&
        pr.base.ref === 'main' && pr.base.repo.full_name.toLowerCase() === repo.toLowerCase() &&
        pr.head.repo?.full_name.toLowerCase() === repo.toLowerCase() && pr.head.sha === sha,
    'Require a non-draft same-repository PR targeting main at exactly the queued SHA');
}
export function review(reviews, pr, sha, owners) {
    const latest = new Map();
    for (const r of reviews) {
        const login = r.user?.login?.toLowerCase();
        if (login && ['APPROVED', 'DISMISSED', 'CHANGES_REQUESTED'].includes(r.state)) latest.set(login, r);
    }
    check(![...latest.values()].some(r => r.state === 'CHANGES_REQUESTED'), 'Unresolved changes requested');
    check([...latest].some(([login, r]) => owners.includes(login) && login !== pr.user.login.toLowerCase() &&
        r.commit_id === sha && r.state === 'APPROVED'), 'Missing authorized approval for this exact head');
}
async function request(path, { token, body } = {}) {
    const res = await fetch(api + path, { redirect: 'error', signal: AbortSignal.timeout(20000),
        method: body ? 'POST' : 'GET', headers: {
            Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
            ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }),
        }, ...(body && { body: JSON.stringify(body) }) });
    check(res.ok, `GitHub returned HTTP ${res.status}`);
    return res.json();
}
async function statusToken(repo, env) {
    const enc = x => Buffer.from(JSON.stringify(x)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: env.STATUS_APP_ID, iat: now - 60, exp: now + 480 })}`;
    const jwt = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), Buffer.from(env.STATUS_APP_KEY_BASE64, 'base64')).toString('base64url')}`;
    const { id } = await request(`/repos/${repo}/installation`, { token: jwt });
    return (await request(`/app/installations/${id}/access_tokens`, { token: jwt, body: {
        repositories: [repo.split('/')[1]], permissions: { statuses: 'write' },
    } })).token;
}
export async function main(mode, env = process.env) {
    const { REVIEWED_SHA: sha, PR_NUMBER: number, BUILD_REPOSITORY_NAME: repo } = env;
    check(env.BUILD_SOURCEBRANCH === 'refs/heads/main' && env.BUILD_REASON === 'Manual', 'Trusted main manual run required');
    check(/^[A-Za-z0-9][A-Za-z0-9-]*\/ms-identity-javascript-nodejs-tutorial$/i.test(repo) &&
        /^[0-9a-f]{40}$/.test(sha) && /^[1-9]\d*$/.test(number), 'Invalid target');
    if (mode === 'pending' || mode === 'verify') {
        const pr = await request(`/repos/${repo}/pulls/${number}`);
        identity(pr, repo, sha, number);
        if (mode === 'verify') {
            const reviews = [];
            for (let page = 1; ; page++) {
                const batch = await request(`/repos/${repo}/pulls/${number}/reviews?per_page=100&page=${page}`);
                reviews.push(...batch);
                if (batch.length < 100) break;
            }
            review(reviews, pr, sha, env.LAB_REVIEWERS.toLowerCase().split(',').map(s => s.trim()));
            return;
        }
        console.log('##vso[task.setvariable variable=bound;isOutput=true]yes');
    } else check(mode === 'finish', 'Unknown mode');
    const state = mode === 'pending' ? 'pending' : env.LIVE_RESULT === 'Succeeded' ? 'success' : 'failure';
    const target_url = `${env.SYSTEM_COLLECTIONURI}${env.SYSTEM_TEAMPROJECTID}/_build/results?buildId=${env.BUILD_BUILDID}`;
    const sent = await request(`/repos/${repo}/statuses/${sha}`, { token: await statusToken(repo, env), body: {
        state, context, target_url, description: `Protected lab: ${state}`,
    } });
    check(sent.state === state && sent.context === context && sent.target_url === target_url, 'Status acknowledgement mismatch');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main(process.argv[2]).catch(e => { console.error(e.message); process.exitCode = 1; });
}
