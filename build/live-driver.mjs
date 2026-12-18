import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const scenarios = {
    signin: ['1-Authentication/1-sign-in', '/id'],
    graph: ['2-Authorization/1-call-graph', '/profile'],
    role: ['4-AccessControl/1-app-roles', '/todolist'],
    group: ['4-AccessControl/2-security-groups', '/todolist'],
    bff: ['5-AdvancedScenarios/1-call-graph-bff', '/auth/login?postLoginRedirectUri=/auth/account&scopesToConsent=User.Read'],
};
const base = 'http://localhost:4000';
const idp = 'https://login.microsoftonline.com';
const driver = 'http://127.0.0.1:9515';
const env = process.env;
const ids = ['LAB_TENANT_ID', 'LAB_CLIENT_ID', 'LAB_USER_OID', 'LAB_ADMIN_GROUP', 'LAB_MEMBER_GROUP'];
const phases = new Map(Object.keys(scenarios).map(name => [name, 'not run']));
const results = resolve(env.AGENT_TEMPDIRECTORY || '.', `live-results-${env.NODE_MAJOR}`);
function report() {
    mkdirSync(results, { recursive: true });
    const failing = [...phases.values()].filter(Boolean).length;
    writeFileSync(resolve(results, 'results.xml'), `<testsuite name="live-node-${env.NODE_MAJOR}" tests="${phases.size}" failures="${failing}">\n` +
        [...phases].map(([name, phase]) => `<testcase classname="live.node${env.NODE_MAJOR}" name="${name}">${phase ? `<failure message="${phase}"/>` : ''}</testcase>`).join('\n') +
        '\n</testsuite>\n');
}
function assert(ok) { if (!ok) throw new Error('assertion failed'); }
async function wd(path, body, method) {
    const response = await fetch(driver + path, { method: method || (body ? 'POST' : 'GET'),
        headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30000) });
    assert(response.ok);
    return (await response.json()).value;
}
async function ready(probe, attempts = 50) {
    for (let i = 0; i < attempts; i++) {
        try { if (await probe()) return; } catch { /* Startup and browser navigation are asynchronous. */ }
        await sleep(500);
    }
    throw new Error('not ready');
}
// Submitted only inside the official sign-in origin. Never approve consent, MFA, or policy prompts.
function signInField(origin) {
    if (location.origin !== origin) return null;
    const visible = el => el && el.offsetWidth && el.offsetHeight;
    const field = [...document.querySelectorAll('input[type=password],input[type=email]')].find(visible);
    if (field && field.form && new URL(field.form.action).origin === origin && !field.value) {
        return { field, password: field.type === 'password' };
    } else if (document.querySelector('#KmsiDescription') && visible(document.querySelector('#idBtn_Back'))) {
        document.querySelector('#idBtn_Back').click();
    }
    return null;
}
async function run(name, [folder, start]) {
    const container = 'maintenance-live-sample';
    const docker = args => execFileSync('docker', args, { stdio: 'ignore', timeout: 45000 });
    const mount = `${fileURLToPath(new URL('./live-config.cjs', import.meta.url))}:/runner/config.cjs:ro`;
    let session;
    try {
        phases.set(name, 'sample startup');
        docker(['run', '-d', '--rm', '--name', container, '--read-only', '--cap-drop=ALL',
            '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=1g', '--log-driver=none',
            '-p', '127.0.0.1:4000:4000', '-w', `/sample/${folder}/App`, '-v', mount,
            ...['LAB_CLIENT_SECRET', 'LAB_TENANT_ID', 'LAB_CLIENT_ID', 'LAB_MEMBER_GROUP', 'LAB_ADMIN_GROUP'].flatMap(k => ['-e', k]),
            'maintenance-live', 'node', '-r', '/runner/config.cjs', name === 'bff' ? 'app.js' : 'server.js']);
        await ready(async () => (await fetch(base, { redirect: 'manual', signal: AbortSignal.timeout(1500) })).status < 400);
        phases.set(name, 'fresh browser');
        const { sessionId } = await wd('/session', { capabilities: { alwaysMatch: { browserName: 'chrome',
            pageLoadStrategy: 'eager', 'goog:chromeOptions': { args: ['--headless=new', '--disable-dev-shm-usage'] } } } });
        session = `/session/${sessionId}`;
        const js = (script, ...args) => wd(`${session}/execute/sync`, { script, args });
        const navigate = path => wd(`${session}/url`, { url: base + path });
        if (name === 'bff') {
            await navigate('/auth/profile');
            assert(await js(`return location.origin === arguments[0] && JSON.parse(document.body.innerText).error === 'unauthorized'`, base));
            assert(await js(`return fetch('/auth/profile').then(r => r.status === 401)`));
        }
        phases.set(name, 'interactive sign-in');
        await navigate(start);
        let sawIdp = false;
        const submitted = new Set();
        await ready(async () => {
            const origin = new URL(await wd(`${session}/url`)).origin;
            if (origin === idp) {
                sawIdp = true;
                const match = await js(`return (${signInField})(arguments[0])`, idp);
                if (match && !submitted.has(match.password)) {
                    submitted.add(match.password);
                    // A navigation invalidates the element reference rather than typing into a new origin.
                    const element = match.field['element-6066-11e4-a52e-4f735466cecf'];
                    await wd(`${session}/element/${encodeURIComponent(element)}/value`, {
                        text: (match.password ? env.LAB_PASSWORD : env.LAB_USERNAME) + '\uE007',
                    });
                }
            }
            return sawIdp && origin === base;
        }, 120);
        phases.set(name, 'authenticated route');
        const oid = env.LAB_USER_OID.toLowerCase();
        const tableHas = (key, value) => js(`return location.origin === arguments[0] &&
            [...document.querySelectorAll('tbody tr')].some(row => row.cells[0]?.textContent.trim() === arguments[1]
                && row.cells[1]?.textContent.trim().toLowerCase() === arguments[2])`, base, key, value);
        if (name === 'signin' || name === 'graph') {
            await navigate(start);
            assert(await tableHas(name === 'signin' ? 'oid' : 'id', oid));
        } else if (name === 'bff') {
            assert(await js(`return location.origin === arguments[0] && location.pathname === '/auth/account'
                && JSON.parse(document.body.innerText).localAccountId.toLowerCase() === arguments[1]`, base, oid));
            const success = await js(`return fetch('/auth/profile').then(async r =>
                r.status === 200 && (await r.json()).id.toLowerCase() === arguments[0])`, oid);
            assert(success);
        } else {
            await navigate('/id');
            assert(await tableHas('oid', oid));
            await navigate('/todolist');
            assert(await js(`return location.origin === arguments[0] && location.pathname === '/todolist' && document.title === 'Todolist'`, base));
            assert(await js(`return fetch('/dashboard', {redirect: 'manual'}).then(r => r.status === 403)`));
        }
        phases.set(name, '');
    } finally {
        if (session) await wd(session, undefined, 'DELETE').catch(() => {});
        try { docker(['rm', '-f', container]); } catch { /* May already have exited. */ }
        report();
    }
}
async function main() {
    assert(['20', '22', '24'].includes(env.NODE_MAJOR));
    report();
    if (process.argv[2] === '--init') return;
    assert(ids.every(k => /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(env[k])));
    assert(env.LAB_MEMBER_GROUP !== env.LAB_ADMIN_GROUP);
    assert(['LAB_CLIENT_SECRET', 'LAB_PASSWORD', 'LAB_USERNAME'].every(k => env[k] && !env[k].startsWith('$(')));
    const chrome = spawn('chromedriver', ['--port=9515', '--allowed-ips=127.0.0.1'], {
        stdio: 'ignore', env: { PATH: env.PATH, HOME: env.HOME, LANG: 'en_US.UTF-8' },
    });
    chrome.on('error', () => {});
    try {
        await ready(async () => (await wd('/status')).ready);
        for (const [name, scenario] of Object.entries(scenarios)) {
            try { await run(name, scenario); } catch { /* Publish only controlled diagnostics. */ }
            console.log(`${name}: ${phases.get(name) || 'passed'}`);
        }
        assert(phases.size === 5 && [...phases.values()].every(s => !s));
    } finally { chrome.kill(); }
}
main().catch(() => { console.error('Protected live suite incomplete or failed; see per-scenario results.'); process.exitCode = 1; });
