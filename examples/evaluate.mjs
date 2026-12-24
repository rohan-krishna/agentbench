import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';

const {
    values,
    positionals: [file, command, ...args],
} = parseArgs({
    allowPositionals: true,
    options: { trace: { type: 'string' }, scenario: { type: 'string' }, advance: { type: 'string' } },
});
const base = process.env.AGENTBENCH_URL;
const token = process.env.AGENTBENCH_OPERATOR_TOKEN;
if (
    !['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base) ||
    !token ||
    !file ||
    (!command && !values.trace)
)
    throw Error(
        'Set local AGENTBENCH_URL and AGENTBENCH_OPERATOR_TOKEN. Supply a world JSON file and --trace FILE or -- COMMAND.',
    );
const load = async (path) => JSON.parse(await readFile(path, 'utf8'));
const config = await load(file);
const twin = config.product.twin;
if (values.scenario) {
    if (!Object.hasOwn(twin.scenarios, values.scenario)) throw Error('Unknown scenario');
    config.script = twin.scenarios[values.scenario];
}
async function operator(path, body, method = body ? 'POST' : 'GET') {
    const r = await fetch(base + '/api/v1' + path, {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body && JSON.stringify(body),
        redirect: 'error',
    });
    if (!r.ok) throw Error(method + ' ' + path + ' returned ' + r.status);
    if (r.status !== 204) return r.json();
}
if (values.trace) {
    const report = await operator('/trace-checks', { config, steps: await load(values.trace) });
    console.log(JSON.stringify(report));
    if (!report.matched) process.exitCode = 1;
}
if (command && !process.exitCode) {
    const world = await operator('/worlds', config);
    const path = '/worlds/' + world.id;
    const generation = world.generation;
    const cred = await operator(path + '/credentials', { generation });
    try {
        const env = { PATH: process.env.PATH, AGENTBENCH_AGENT_TOKEN: cred.token };
        for (const { service } of twin.routes)
            env[service.toUpperCase().replaceAll('-', '_') + '_BASE_URL'] = base + '/api/v1/twin/' + service;
        const code = await new Promise((resolve, reject) => {
            const child = spawn(command, args, { env, stdio: ['ignore', 'inherit', 'inherit'], timeout: 120000 });
            child.once('error', reject);
            child.once('exit', resolve);
        });
        if (code !== 0) throw Error('Agent process failed');
        if (values.advance) await operator(path + '/advances', { generation, by_ms: Number(values.advance) });
        const history = path + '/generations/' + generation;
        const state = await operator(history + '/state');
        const replay = await operator(history + '/verifications', {});
        const passed = !!state.checks?.length && state.checks.every((c) => c.passed) && replay.matched;
        console.log(JSON.stringify({ world: world.id, passed, checks: state.checks, replay }));
        if (!passed) process.exitCode = 1;
    } finally {
        await operator(path + '/credentials/' + cred.key_id, undefined, 'DELETE');
    }
}
