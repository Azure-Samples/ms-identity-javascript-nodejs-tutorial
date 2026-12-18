import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Keep the wrapper first: the chapter apps install it via a local file link.
const projects = [
    ['wrapper', 'Common/msal-node-wrapper', 'jest'],
    ['sign-in', '1-Authentication/1-sign-in/App', 'jest-functional'],
    ['delegated-graph', '2-Authorization/1-call-graph/App', 'jest-functional'],
    ['deployment', '3-Deployment/App', 'jest'],
    ['app-roles', '4-AccessControl/1-app-roles/App', 'jest-functional'],
    ['security-groups', '4-AccessControl/2-security-groups/App', 'jest-functional'],
    ['bff-server', '5-AdvancedScenarios/1-call-graph-bff/App', 'node-functional'],
    ['bff-client', '5-AdvancedScenarios/1-call-graph-bff/App/client', 'build-only']
];

const output = resolve('sample-results');
mkdirSync(output, { recursive: true });

for (const [scenario, cwd, kind] of projects) {
    const report = { scenario, node: process.version, commit: process.env.TEST_COMMIT || null };
    const windows = process.platform === 'win32';
    function npm(stage, args, capture = false) {
        report.stage = stage;
        const run = spawnSync(windows ? 'cmd.exe' : 'npm', windows ? ['/d', '/c', 'npm.cmd', ...args] : args, {
            cwd, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', maxBuffer: 32 * 1024 * 1024
        });
        report.exitCode = run.status;
        if (run.error) throw new Error('command could not complete');
        if (stage === 'audit') report.auditExitCode = run.status;
        else if (!capture && run.status !== 0) throw new Error('command failed');
        return run.stdout;
    }

    console.log(`::group::${scenario}`);
    try {
        npm('install', ['ci']);
        npm('audit', ['audit', '--omit=dev']);
        npm('build', scenario === 'wrapper' || kind === 'build-only'
            ? ['run', 'build'] : ['run', 'build', '--if-present']);
        if (kind === 'build-only') {
            npm('optional tests', ['test', '--if-present']);
        } else {
            let counts;
            if (kind.startsWith('jest')) {
                const raw = npm('tests', ['--silent', 'test', '--', '--runInBand', '--json'], true);
                let result;
                try { result = JSON.parse(raw); } catch { throw new Error('missing or malformed Jest report'); }
                const cases = (result?.testResults ?? []).flatMap(s => s.assertionResults ?? []);
                counts = {
                    passed: cases.filter(c => c.status === 'passed').length,
                    failed: cases.filter(c => c.status === 'failed').length,
                    functional: cases.filter(c => c.status === 'passed' && c.title.startsWith('[functional]')).length
                };
            } else {
                const raw = npm('tests', ['--silent', 'test', '--', '--test-reporter=tap'], true);
                counts = {
                    passed: Number(/^# pass (\d+)\r?$/m.exec(raw)?.[1] || 0),
                    failed: Number(/^# fail (\d+)\r?$/m.exec(raw)?.[1] || 0),
                    functional: (raw.match(/^ok \d+ - \[functional\][^\r\n#]*\r?$/gm) ?? []).length
                };
            }
            report.tests = counts;
            if (report.exitCode !== 0 || counts.failed) throw new Error('test command failed');
            if (!counts.passed || (kind.endsWith('-functional') && !counts.functional)) {
                throw new Error('no passing required tests');
            }
        }
        // An audit finding must fail CI without hiding independent functional results.
        if (report.auditExitCode !== 0) {
            report.stage = 'audit';
            report.exitCode = report.auditExitCode;
            throw new Error('command failed');
        }
        report.status = 'PASS';
    } catch (error) {
        report.status = 'FAIL';
        // Never publish command output, stacks, assertion values, env, or HTTP traffic.
        const reasons = ['command could not complete', 'command failed', 'missing or malformed Jest report',
            'test command failed', 'no passing required tests'];
        report.reason = reasons.includes(error.message) ? error.message : 'invalid result';
        process.exitCode = 1;
    }
    console.log(JSON.stringify(report));
    writeFileSync(resolve(output, `${scenario}.json`), JSON.stringify(report, null, 2) + '\n');
    console.log('::endgroup::');
}
