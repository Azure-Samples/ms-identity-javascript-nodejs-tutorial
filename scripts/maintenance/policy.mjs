import { posix as path } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const NODE = '@azure/msal-node';
export const COMMON = '@azure/msal-common';
export const WRAPPER = 'Common/msal-node-wrapper/package.json';
export const BFF = '5-AdvancedScenarios/1-call-graph-bff/App/package.json';
export const names = [NODE, COMMON];
export const lockPath = file => file.replace(/package\.json$/, 'package-lock.json');
const key = name => `node_modules/${name}`;
export function check(value, message) {
    if (!value) throw new Error(message);
}
export const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export function version(v) {
    check(typeof v === 'string' && stable.test(v) && v.length < 32, `Not a stable exact version: ${v}`);
    const parts = v.split('.').map(Number);
    check(parts.every(Number.isSafeInteger), 'Version is out of bounds');
    return parts;
}
export function compare(a, b) {
    const x = version(a), y = version(b);
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
// A deliberately small range language. Unsupported npm syntax needs manual review.
function satisfies(v, range) {
    version(v);
    return range.split(/\s*\|\|\s*/).some(branch => branch.trim().split(/\s+/).every(term => {
        if (term === '*') return true;
        const [, op, base] = /^(>=|<=|>|<|=|\^|~)?(\d+\.\d+\.\d+)$/.exec(term) || [];
        check(base, `Unsupported dependency range: ${range}`);
        const c = compare(v, base);
        const [M,m,p] = version(base);
        switch (op) {
            case '^': return c >= 0 && compare(v, M ? `${M+1}.0.0` : m ? `0.${m+1}.0` : `0.0.${p+1}`) < 0;
            case '~': return c >= 0 && compare(v, `${M}.${m+1}.0`) < 0;
            case '>=': return c >= 0;
            case '<=': return c <= 0;
            case '>': return c > 0;
            case '<': return c < 0;
            default: return c === 0;
        }
    }));
}
function runtimeFloor(range) {
    const m = /^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(range);
    check(m, `Cannot prove Node runtime coverage for ${range}; migration review required`);
    return `${m[1]}.${m[2] || 0}.${m[3] || 0}`;
}

export function discover(documents) {
    const direct = [], linked = [];
    for (const [file, manifest] of Object.entries(documents).filter(([f]) => f.endsWith('/package.json'))) {
        const deps = manifest.dependencies || {};
        const selected = names.filter(n => Object.hasOwn(deps, n));
        if (selected.length) {
            check(file === WRAPPER || file === BFF, `Unexpected direct identity consumer ${file}`);
            const lock = documents[lockPath(file)];
            check(lock?.lockfileVersion === 3 && isDeepStrictEqual(lock.packages[''].dependencies, deps),
                `Manifest/lock mismatch: ${file}`);
            for (const name of selected) {
                const range = deps[name], current = lock.packages[key(name)]?.version;
                version(range.replace(/^[~^]/, ''));
                check(satisfies(current, range), `Locked ${name} does not match ${file}`);
                direct.push({ manifest: file, name, range, current });
            }
        }
        const spec = deps['msal-node-wrapper'];
        if (!spec) continue;
        if (file === '3-Deployment/App/package.json' && spec === 'file:./msal-node-wrapper-1.0.0-beta.tgz') continue;
        const target = spec.slice('file:'.length);
        check(spec.startsWith('file:') && path.join(path.dirname(file), target, 'package.json') === WRAPPER,
            `Unknown wrapper reference in ${file}`);
        const lock = documents[lockPath(file)];
        const link = lock?.packages?.[key('msal-node-wrapper')];
        check(lock?.lockfileVersion === 3 && link?.link === true && link.resolved === target &&
            lock.packages[''].dependencies?.['msal-node-wrapper'] === spec &&
            isDeepStrictEqual(lock.packages[target]?.dependencies, documents[WRAPPER]?.dependencies),
        `Linked wrapper metadata differs: ${file}`);
        linked.push({ manifest: file, target });
    }
    check(direct.length === 3 && direct.some(d => d.manifest === BFF && d.name === NODE) &&
        names.every(name => direct.some(d => d.manifest === WRAPPER && d.name === name)),
    'Direct identity dependency inventory changed');
    return { direct, linked };
}

// Only project a lock update when the existing, non-identity graph can satisfy it.
// Never let an npm resolution or lifecycle script run during planning or implementation.
function verifyClosure(packages, location, record) {
    for (const group of ['dependencies', 'peerDependencies']) {
        for (const [name, range] of Object.entries(record[group] || {})) {
            let parent = group === 'dependencies' ? location : location.split('/node_modules/')[0];
            if (group === 'peerDependencies' && parent === location) parent = '';
            let found;
            for (;;) {
                found = packages[[parent, key(name)].filter(Boolean).join('/')];
                if (found || !parent) break;
                parent = parent.includes('/node_modules/') ? parent.slice(0, parent.lastIndexOf('/node_modules/')) : '';
            }
            if (!found && group === 'peerDependencies' && record.peerDependenciesMeta?.[name]?.optional) continue;
            check(found && satisfies(found.version, range), `Unsatisfied ${group}: ${location} requires ${name} ${range}`);
        }
    }
}

export function project(documents, latest, releases) {
    const { direct, linked } = discover(documents);
    const next = structuredClone(documents), updates = [];
    for (const { manifest, name, range, current } of direct) {
        const to = latest[name];
        check(compare(to, current) >= 0, `Refusing ${name} downgrade from ${current} to ${to}`);
        if (current === to) continue;
        const toRange = range.replace(/\d+\.\d+\.\d+$/, to);
        updates.push({ manifest, name, from: current, fromRange: range, to, toRange });
        next[manifest].dependencies[name] = toRange;
        next[lockPath(manifest)].packages[''].dependencies[name] = toRange;
        if (manifest === WRAPPER) {
            for (const { manifest: consumer, target } of linked) {
                next[lockPath(consumer)].packages[target].dependencies[name] = toRange;
            }
        }
    }
    for (const manifest of [WRAPPER, BFF]) {
        const pkgs = next[lockPath(manifest)].packages;
        const node = releases[`${NODE}@${latest[NODE]}`].record;
        const nestedVersion = node.dependencies?.[COMMON];
        version(nestedVersion);
        const commonVersion = manifest === WRAPPER ? latest[COMMON] : nestedVersion;
        const nestedKey = `${key(NODE)}/${key(COMMON)}`;
        const desired = new Map([[key(NODE), [NODE, latest[NODE]]], [key(COMMON), [COMMON, commonVersion]]]);
        if (nestedVersion !== commonVersion) desired.set(nestedKey, [COMMON, nestedVersion]);
        const changing = updates.some(u => u.manifest === manifest);
        if (changing && !desired.has(nestedKey)) delete pkgs[nestedKey];
        for (const [location, [name, to]] of desired) {
            const { record, sha1 } = releases[`${name}@${to}`];
            for (const file of [manifest, ...(manifest === WRAPPER ? linked.map(x => x.manifest) : [])]) {
                check(compare(runtimeFloor(record.engines?.node), runtimeFloor(next[file].engines?.node)) <= 0,
                    `${name}@${to} drops Node coverage in ${file}; reviewed runtime migration required`);
            }
            if (changing && pkgs[location]?.version !== to) pkgs[location] = structuredClone(record);
            check(pkgs[location]?.version === to, `Inconsistent ${name} lock in ${manifest}`);
            check(pkgs[location].integrity === record.integrity || pkgs[location].integrity === sha1,
                `${name} artifact digest mismatch in ${manifest}`);
            for (const field of ['dependencies','peerDependencies','peerDependenciesMeta','engines']) {
                check(isDeepStrictEqual(pkgs[location][field], record[field]), `${name} ${field} lock mismatch in ${manifest}`);
            }
        }
        if (!desired.has(nestedKey)) check(!pkgs[nestedKey] || pkgs[nestedKey].version === nestedVersion,
            `Inconsistent nested ${COMMON} in ${manifest}`);
        for (const [location, [name, to]] of desired) verifyClosure(pkgs, location, releases[`${name}@${to}`].record);
        // Check consumers' inbound dependency/peer constraints too, not just the new packages' peers.
        for (const [location, pkg] of Object.entries(pkgs)) {
            if (!location || desired.has(location)) continue;
            for (const group of ['dependencies','peerDependencies']) {
                const filtered = Object.entries(pkg[group] || {}).filter(([name]) => names.includes(name));
                if (filtered.length) verifyClosure(pkgs, location, { [group]: Object.fromEntries(filtered),
                    peerDependenciesMeta: pkg.peerDependenciesMeta });
            }
        }
        if (changing && manifest === WRAPPER) {
            for (const { manifest: consumer, target } of linked) {
                const linkedPkgs = next[lockPath(consumer)].packages, prefix = `${target}/`;
                // Older locks also snapshot the external link's node_modules; newer ones only record the link.
                if (![...desired.keys()].some(location => linkedPkgs[prefix + location])) continue;
                if (!desired.has(nestedKey)) delete linkedPkgs[prefix + nestedKey];
                for (const [location, [name, to]] of desired) {
                    linkedPkgs[prefix + location] = structuredClone(releases[`${name}@${to}`].record);
                }
                const subtree = Object.fromEntries(Object.entries(linkedPkgs)
                    .filter(([loc]) => loc.startsWith(prefix)).map(([loc, rec]) => [loc.slice(prefix.length), rec]));
                for (const location of desired.keys()) verifyClosure(subtree, location, subtree[location]);
            }
        }
    }
    const files = Object.keys(next).filter(f => !isDeepStrictEqual(next[f], documents[f])).sort();
    return { updates, files, next };
}
