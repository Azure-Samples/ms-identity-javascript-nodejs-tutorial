import { check, compare, discover, names, NODE, COMMON, project, stable, version } from './policy.mjs';
import { isDeepStrictEqual } from 'node:util';

const upstream = 'AzureAD/microsoft-authentication-library-for-js';
const github = 'https://api.github.com';
const registry = 'https://registry.npmjs.org';
const source = `https://github.com/${upstream}`;
export function repository(value) {
    check(/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value), 'Set GITHUB_REPOSITORY to owner/name');
    return value;
}

export async function fetchJson(url) {
    const host = new URL(url).origin;
    check([registry, github].includes(host), 'Unexpected metadata origin');
    const headers = { 'user-agent': 'msal-sample-maintenance', accept: 'application/json' };
    if (host === github) {
        const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
        if (token) headers.authorization = `Bearer ${token}`;
    }
    let response;
    try {
        response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30000) });
    } catch (error) {
        throw new Error(`Metadata unavailable: ${url} (${error.cause?.code || error.name})`);
    }
    if (!response.ok) throw Object.assign(new Error(`Metadata unavailable: ${response.status} ${url}`), { status: response.status });
    return response.json();
}

async function manifestAt(api, path, sha, read) {
    const blob = await read(`${api}/contents/${path}?ref=${sha}`);
    check(blob.type === 'file' && blob.path === path && blob.encoding === 'base64' && typeof blob.content === 'string',
        `Missing source manifest at ${sha}:${path}`);
    const encoded = blob.content.replace(/[\r\n]/g, '');
    const bytes = Buffer.from(encoded, 'base64');
    check(bytes.length && bytes.toString('base64') === encoded, `Invalid source manifest encoding at ${sha}:${path}`);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function release(name, selector, read) {
    check(names.includes(name), 'Unknown identity package');
    if (selector !== 'latest') version(selector);
    const endpoint = `${registry}/${encodeURIComponent(name)}/${selector}`;
    const pkg = await read(endpoint);
    version(pkg.version);
    const v = pkg.version, slug = name.split('/')[1];
    check(pkg.name === name && (selector === 'latest' || v === selector) && !pkg.deprecated, `Invalid ${name} metadata`);
    const url = pkg.repository?.url?.replace(/^git\+/, '').replace(/\.git$/, '');
    check(url?.toLowerCase() === source.toLowerCase(), `Unexpected source repository for ${name}`);
    const tarball = `${registry}/${name}/-/${slug}-${v}.tgz`;
    check(pkg.dist?.tarball === tarball && /^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.dist.integrity) &&
        /^[0-9a-f]{40}$/.test(pkg.dist.shasum), `Invalid npm artifact evidence for ${name}`);
    check(!pkg.optionalDependencies && !pkg.bundleDependencies?.length && !pkg.bundledDependencies?.length &&
        !pkg.os && !pkg.cpu && !pkg.libc && !pkg.scripts?.install && !pkg.scripts?.preinstall &&
        !pkg.scripts?.postinstall && pkg.engines?.node, `Manual review needed for ${name} platform/install requirements`);
    const tag = `${slug}-v${v}`;
    const tagUrl = `${source}/releases/tag/${tag}`;
    const api = `${github}/repos/${upstream}`;
    let rel;
    try {
        rel = await read(`${api}/releases/tags/${tag}`);
    } catch (error) {
        if (selector !== 'latest' || error.status !== 404) throw error;
        const index = await read(`${registry}/${encodeURIComponent(name)}`);
        check(index.name === name && Object.hasOwn(index.versions, v) && index['dist-tags']?.latest === v,
            `Inconsistent npm version index for ${name}@${v}`);
        const [previous] = Object.keys(index.versions).filter(s => stable.test(s) && compare(s, v) < 0).sort((a, b) => compare(b, a));
        check(previous, `No previous stable npm version for ${name}@${v}`);
        const reason = `${name}@${v} has no GitHub release (404); trying previous stable ${previous}`;
        try {
            return { ...await release(name, previous, read), fallback: reason };
        } catch (cause) {
            throw new Error(`${reason}: ${cause.message}`, { cause });
        }
    }
    const commit = await read(`${api}/commits/${tag}`);
    check(rel.tag_name === tag && rel.html_url === tagUrl && rel.draft === false && rel.prerelease === false &&
        typeof rel.published_at === 'string' && Number.isFinite(Date.parse(rel.published_at)) && /^[a-f0-9]{40}$/.test(commit.sha),
    `Missing stable upstream release evidence for ${name}@${v}`);
    const hasGitHead = Object.hasOwn(pkg, 'gitHead');
    let sourceSha = hasGitHead ? pkg.gitHead : commit.sha;
    let sourceRef = hasGitHead ? 'npm.gitHead' : 'release-tag';
    check(typeof sourceSha === 'string' && /^[a-f0-9]{40}$/.test(sourceSha), `Invalid source SHA for ${name}@${v}`);
    const path = `lib/${slug}/package.json`;
    let manifest = await manifestAt(api, path, sourceSha, read);
    // MSAL tags the build input, then commits the version stamps in a post-release PR.
    if (sourceSha === commit.sha && manifest.name === name && isDeepStrictEqual(manifest.engines, pkg.engines) &&
        stable.test(manifest.version) && compare(manifest.version, v) < 0 && rel.target_commitish === 'dev') {
        const until = new Date(Date.parse(rel.published_at) + 7 * 86400000).toISOString();
        const query = new URLSearchParams({ sha: 'dev', path, since: rel.published_at, until, per_page: '100' });
        const history = await read(`${api}/commits?${query}`);
        check(Array.isArray(history) && history.length < 100, 'Incomplete post-release history');
        const children = history.filter(c => c.parents?.length === 1 && c.parents[0].sha === sourceSha &&
            /^Post-release PR \(#\d+\)(?:\n|$)/.test(c.commit?.message));
        check(children.length === 1 && /^[a-f0-9]{40}$/.test(children[0].sha), `No unique post-release stamp for ${name}@${v}`);
        const child = children[0].sha;
        const diff = await read(`${api}/compare/${sourceSha}...${child}`);
        const prefix = `lib/${slug}/`;
        const stamps = ['package.json','CHANGELOG.md','CHANGELOG.json','src/packageMetadata.ts',`apiReview/${slug}.api.md`];
        check(diff.status === 'ahead' && diff.ahead_by === 1 && diff.files?.length < 300 &&
            diff.files.some(f => f.filename === path) && diff.files.every(f =>
                !f.previous_filename && (!f.filename.startsWith(prefix) ||
                    (f.status === 'modified' && stamps.includes(f.filename.slice(prefix.length))))),
        `Unexpected changes in post-release stamp for ${name}@${v}`);
        const metadata = diff.files.find(f => f.filename === `${prefix}src/packageMetadata.ts`);
        check(metadata?.additions === 1 && metadata.deletions === 1 &&
            isDeepStrictEqual(metadata.patch?.split('\n').filter(line => /^[+-]/.test(line)),
                [`-export const version = "${manifest.version}";`, `+export const version = "${v}";`]),
        `Invalid generated version stamp for ${name}@${v}`);
        sourceSha = child;
        sourceRef = 'post-release-stamp';
        manifest = await manifestAt(api, path, child, read);
        check(isDeepStrictEqual(manifest.dependencies, pkg.dependencies), `Stamped dependencies mismatch for ${name}@${v}`);
    }
    check(manifest.name === name && manifest.version === v && isDeepStrictEqual(manifest.engines, pkg.engines),
        `Source manifest name/version/engines mismatch for ${name}@${v} at ${sourceSha}`);
    const record = { version: v, resolved: tarball, integrity: pkg.dist.integrity };
    for (const field of ['license','dependencies','engines','peerDependencies','peerDependenciesMeta']) {
        if (pkg[field] !== undefined) record[field] = pkg[field];
    }
    return { name, version: v, registry: `${registry}/${encodeURIComponent(name)}/${v}`,
        release: tagUrl, publishedAt: rel.published_at, tagCommit: commit.sha,
        sourceRef, source: `${source}/blob/${sourceSha}/${path}`,
        sha1: `sha1-${Buffer.from(pkg.dist.shasum, 'hex').toString('base64')}`, record };
}

export async function acquire(read = fetchJson) {
    const entries = await Promise.all(names.map(n => release(n, 'latest', read)));
    const latest = Object.fromEntries(entries.map(e => [e.name, e.version]));
    const common = entries.find(e => e.name === NODE).record.dependencies?.[COMMON];
    version(common);
    if (common !== latest[COMMON]) entries.push(await release(COMMON, common, read));
    return { latest, releases: Object.fromEntries(entries.map(e => [`${e.name}@${e.version}`, e])) };
}

async function* pages(url, read, max = 100) {
    for (let page = 1; page <= max; page++) {
        const batch = await read(`${url}${url.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
        check(Array.isArray(batch) && batch.length <= 100, 'Incomplete GitHub pagination evidence');
        yield* batch;
        if (batch.length < 100) return;
    }
    throw new Error('GitHub result limit reached; cannot exclude overlap');
}
export async function overlap(repo, files, read = fetchJson) {
    const base = `${github}/repos/${repository(repo)}/pulls`;
    for await (const pr of pages(`${base}?state=open`, read)) {
        check(Number.isSafeInteger(pr.number) && pr.number > 0 && typeof pr.title === 'string' &&
            typeof pr.head?.ref === 'string', 'Invalid GitHub PR metadata');
        const label = `${pr.title} ${pr.head.ref}`;
        if (/msal[-/](?:node|common)/i.test(label) && /bump|update|upgrade|dependabot|maintenance/i.test(label)) return pr.number;
        for await (const entry of pages(`${base}/${pr.number}/files`, read, 30)) {
            check(typeof entry.filename === 'string' && (entry.status !== 'renamed' || typeof entry.previous_filename === 'string'),
                'Invalid GitHub PR filename evidence');
            if (files.includes(entry.filename) || files.includes(entry.previous_filename)) return pr.number;
        }
    }
    return null;
}

export async function plan(documents, baseSha, repo, read = fetchJson, checkPRs = true) {
    const result = { schema: 1, baseSha, repository: repo, status: 'blocked', reason: '', files: [], updates: [], evidence: {} };
    try {
        repository(repo);
        result.inventory = discover(documents);
        result.evidence = await acquire(read);
        const { files, updates } = project(documents, result.evidence.latest, result.evidence.releases);
        Object.assign(result, { files, updates });
        if (!files.length) return { ...result, status: 'skip', reason: 'Direct locked dependencies are up to date' };
        const pr = checkPRs && await overlap(repo, files, read);
        return pr ? { ...result, status: 'skip', reason: `Open PR #${pr} overlaps`, overlappingPR: pr }
            : { ...result, status: 'update', reason: 'Verified stable identity release available' };
    } catch (error) {
        return { ...result, reason: error.message };
    }
}
