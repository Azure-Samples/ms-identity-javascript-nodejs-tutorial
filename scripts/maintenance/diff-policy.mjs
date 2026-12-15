import { isDeepStrictEqual } from 'node:util';
import { BFF, COMMON, NODE, WRAPPER, check, discover, lockPath } from './policy.mjs';

// Separate from the renderer: even a bug in the shared projection must not authorize
// unrelated edits. Peel off only reviewed JSON fields, then require baseline equality.
export function auditDocument(file, after, baseline, verified) {
    const before = structuredClone(baseline[file]);
    const candidate = structuredClone(after);
    const { latest, releases } = verified.evidence;
    const { linked } = discover(baseline);
    const consumer = linked.find(x => file === lockPath(x.manifest));
    const owner = consumer ? WRAPPER : file.replace(/package-lock\.json$/, 'package.json');
    const updates = verified.updates.filter(u => u.manifest === owner);
    check(updates.length && [WRAPPER, BFF].includes(owner), `Out-of-scope document: ${file}`);

    const manifest = file === owner;
    const dependencyKey = consumer?.target || '';
    const dependencies = (obj) => manifest ? obj.dependencies : obj.packages[dependencyKey].dependencies;
    for (const { name, toRange } of updates) {
        check([COMMON, NODE].includes(name) && dependencies(candidate)[name] === toRange,
            `Unauthorized dependency change: ${file} ${name}`);
        delete dependencies(candidate)[name];
        delete dependencies(before)[name];
    }

    if (!manifest) {
        const prefix = consumer ? `${consumer.target}/` : '';
        const nodeKey = `${prefix}node_modules/${NODE}`, commonKey = `${prefix}node_modules/${COMMON}`;
        const inner = `${nodeKey}/node_modules/${COMMON}`;
        const required = releases[`${NODE}@${latest[NODE]}`].record.dependencies[COMMON];
        const root = owner === WRAPPER ? latest[COMMON] : required;
        const allowed = [[nodeKey, NODE, latest[NODE]], [commonKey, COMMON, root], [inner, COMMON, required]];
        for (const [k, name, v] of allowed) {
            const oldRecord = before.packages[k], newRecord = candidate.packages[k];
            if (isDeepStrictEqual(oldRecord, newRecord)) continue;
            if (consumer) check(baseline[file].packages[nodeKey] || baseline[file].packages[commonKey],
                'Do not introduce a linked node_modules snapshot');
            if (k === inner && required === root) check(newRecord === undefined, 'Redundant nested identity record');
            else check(isDeepStrictEqual(newRecord, releases[`${name}@${v}`].record), `Unverified lock record: ${k}`);
            delete before.packages[k];
            delete candidate.packages[k];
        }
    }
    check(isDeepStrictEqual(before, candidate), `Out-of-scope JSON changes: ${file}`);
}
