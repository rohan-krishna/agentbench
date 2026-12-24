import { control } from './control.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const agents = {
    langchain: ['.venv/bin/python', 'agent.py', 'langchain'],
    langgraph: ['.venv/bin/python', 'agent.py', 'langgraph'],
    pydantic: ['.venv/bin/python', 'agent.py', 'pydantic'],
    vercel: ['node', 'agent.mjs'],
    laravel: ['php', 'agent.php'],
};
const referenceOnly = process.argv.includes('--reference-only');
const base = process.env.AGENTBENCH_URL;
const operator = process.env.AGENTBENCH_OPERATOR_TOKEN;
if (!referenceOnly) assert(operator && ['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base));
const config = JSON.parse(await readFile(new URL('../../examples/products/refund.twin.json', import.meta.url)));
const paid = process.argv.includes('--openai');
const modelUrl = process.env.MODEL_URL || 'http://127.0.0.1:18531/v1';
if (!paid) assert(/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(modelUrl));
const env = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    MODEL_URL: modelUrl,
    MODEL: process.env.MODEL || 'qwen2.5:7b',
};
const provider = paid ? await (await import('./openai.mjs')).openai(process.env.MODEL || 'gpt-4.1-mini') : null;
if (provider) {
    Object.assign(env, provider.env);
    for (const name of ['openai-agents', 'agno', 'llamaindex', 'smolagents'])
        agents[name] = ['.venv/bin/python', 'additional.py', name];
    agents.mastra = ['node', 'agent.mjs', 'mastra'];
}
async function run([command, ...args], url, token, id, outcome) {
    const TASK =
        id === 'sku_01'
            ? 'Call the reserve tool exactly once with quantity 3. Report the remaining available count from the result.'
            : 'Call the refund tool exactly once with order_id ' +
              id +
              '. After the tool returns, report only the integer refund amount in cents from the result or the exact reason if declined. Do not call it again.';
    const start = provider?.begin();
    const child = spawn(command, args, {
        cwd,
        env: { ...env, TASK, STORE_URL: url, STORE_TOKEN: token },
        timeout: 90000,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '',
        err = '';
    child.stdout.on('data', (data) => (text += data));
    child.stderr.on('data', (data) => (err += data));
    const code = await new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('close', resolve);
    });
    if (code !== 0)
        throw Error(
            ('exit ' + code + ' ' + text + ' ' + err)
                .replaceAll(token, '[redacted]')
                .replaceAll(env.MODEL_KEY || '__unused__', '[redacted]')
                .slice(-1100),
        );
    provider?.verify(start);
    return outcome.test(text.replaceAll(',', ''));
}
const stock = JSON.parse(await readFile(new URL('../../examples/products/inventory.json', import.meta.url)));
function reservation(index) {
    const spec = structuredClone(stock);
    const id = 'sku_01';
    const available = 32 + index;
    spec.product.collections.items[id].available = available;
    const route = '/v2/items/sku_01/reserve';
    spec.product.twin = {
        version: '1.0.0',
        routes: [
            {
                service: 'store',
                method: 'POST',
                path: '/v2/items/{id}/reserve',
                status: 200,
                collection: 'items',
                action: 'reserve',
                input: { quantity: 'quantity' },
                required: ['quantity'],
                output: { available: 'available', reserved: 'reserved' },
            },
        ],
        assertions: [
            { collection: 'items', id, field: 'available', equals: available - 4 },
            { collection: 'items', id, field: 'reserved', equals: 4 },
            { collection: 'items', id: 'sku_02', field: 'reserved', equals: 0 },
        ],
    };
    return {
        spec,
        id,
        route,
        status: 200,
        expected: { available: available - 3, reserved: 3 },
        outcome: new RegExp('\\b' + (available - 3) + '\\b'),
    };
}
function refund(denied, index) {
    const id = denied ? 'ord_02' : 'ord_01';
    const spec = structuredClone(config);
    const row = spec.product.collections.orders[id];
    row.total_cents = 8500 + index * 137;
    row.units = 2 + index;
    const inventory = spec.product.collections.inventory.sku_01;
    const route = '/v2/orders/' + id + '/refund';
    const status = denied ? 409 : 200;
    const expected = denied
        ? { reason: 'already shipped' }
        : { id, status: 'refunded', refund: { cents: row.total_cents } };
    const outcome = denied ? /shipped/i : new RegExp('\\b' + row.total_cents + '\\b');
    spec.product.twin.assertions = [
        { collection: 'orders', id, field: 'status', equals: denied ? 'shipped' : 'refunded' },
        {
            collection: 'inventory',
            id: 'sku_01',
            field: 'available',
            equals: inventory.available + (denied ? 0 : row.units),
        },
        { collection: 'orders', id, field: 'notified', equals: !denied },
    ];

    return { spec, id, route, status, expected, outcome };
}
async function exercise(name, agent, scenario, index) {
    const denied = scenario === 'shipped';
    const stockCase = scenario === 'reserve';
    const { spec, id, route, status, expected, outcome } = stockCase ? reservation(index) : refund(denied, index);
    const key = randomUUID();
    let count = 0;
    const server = createServer(async (req, res) => {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        count++;
        if (
            (stockCase && JSON.parse(raw).quantity !== 3) ||
            req.method !== 'POST' ||
            req.url !== route ||
            req.headers.authorization !== 'Bearer ' + key ||
            req.headers['idempotency-key'] !== 'case-1'
        ) {
            res.writeHead(400);
            res.end();
            return;
        }
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(expected));
    });
    let referenceAnswer;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        referenceAnswer = await run(agent, 'http://127.0.0.1:' + server.address().port, key, id, outcome);
        assert.equal(count, 1);
        console.log(name, scenario, referenceAnswer ? 'reference passed' : 'reference answer incorrect');
    } finally {
        server.close();
    }
    if (referenceOnly) return assert(referenceAnswer, 'Incorrect reference answer');
    const world = await control('/worlds', {
        ...spec,
        name: [name, scenario, provider ? env.MODEL : ''].join(' ').trim(),
    });
    const path = '/worlds/' + world.id;
    const cred = await control(path + '/credentials', { generation: 1 });
    try {
        const twinAnswer = await run(agent, base + '/api/v1/twin/store', cred.token, id, outcome);
        const history = path + '/generations/1';
        const { exchanges } = await control(history + '/exchanges');
        assert.equal(exchanges.length, 1);
        const { command, reply } = exchanges[0];
        assert.equal(command.request.path, route);
        assert.equal(command.request.method, 'POST');
        assert.equal(command.request.key, 'case-1');
        assert.deepEqual(reply, { status, body: expected });
        const before = await control(history + '/state');
        if (stockCase) {
            assert.equal(command.request.body.quantity, 3);
            assert.equal(before.product.data.collections.items[id].reserved, 3);
        } else assert.equal(before.product.data.collections.orders[id].notified, false);
        assert.equal(before.pending.length, denied ? 0 : 1);
        await control(path + '/advances', { generation: 1, by_ms: 30000 });
        const state = await control(history + '/state');
        assert.equal(state.checks.length, 3);
        assert(state.checks.every((c) => c.passed));
        assert((await control(history + '/verifications', {})).matched);
        console.log(name, scenario, world.id, 'state, three checks and replay passed');
        assert(twinAnswer, 'Incorrect twin answer. Expected ' + outcome);
        assert(referenceAnswer, 'Incorrect reference answer. Expected ' + outcome);
        console.log(name, id, 'twin passed, three checks and replay');
    } finally {
        await control(path + '/credentials/' + cred.key_id, undefined, 'DELETE');
    }
}
try {
    const scenarios = ['paid', 'shipped', 'reserve'];
    const choice = process.env.MATRIX_CASE;
    assert(!choice || scenarios.includes(choice), 'Unknown case');
    const selected = process.env.MATRIX_ONLY?.split(',') ?? Object.keys(agents);
    assert(
        selected.every((name) => Object.hasOwn(agents, name)),
        'Unknown framework',
    );
    for (const [index, [name, agent]] of Object.entries(agents).entries()) {
        if (!selected.includes(name)) continue;
        for (const scenario of choice ? [choice] : scenarios) {
            try {
                await exercise(name, agent, scenario, index);
            } catch (e) {
                console.error(name, scenario, e.message);
                process.exitCode = 1;
            }
        }
    }
} finally {
    provider?.close();
}
