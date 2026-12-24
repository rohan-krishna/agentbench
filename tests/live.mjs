// Run on a disposable server. Separate TCP connections exercise the real PostgreSQL lock order.
import assert from 'node:assert/strict';
import { request } from 'node:http';
const base = process.env.AGENTBENCH_URL;
const op = process.env.AGENTBENCH_OPERATOR_TOKEN;
assert(['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base) && op);
function send(token, path, body, key) {
    return new Promise((resolve, reject) => {
        const req = request(
            base + '/api/v1' + path,
            {
                method: body ? 'POST' : 'GET',
                agent: false,
                headers: {
                    Authorization: 'Bearer ' + token,
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    ...(key ? { 'Idempotency-Key': key } : {}),
                },
            },
            (res) => {
                let data = '';
                res.on('data', (part) => (data += part));
                res.on('end', () => {
                    try {
                        resolve({ status: res.statusCode, ...JSON.parse(data) });
                    } catch (e) {
                        reject(e);
                    }
                });
            },
        );
        req.setTimeout(30000, () => req.destroy(new Error('Request timed out')));
        req.on('error', reject);
        req.end(body ? JSON.stringify(body) : undefined);
    });
}
async function bank() {
    const world = await send(op, '/worlds', {
        template: 'banking.v1',
        name: 'Concurrent debits',
        approval_threshold_paise: 1000001,
    });
    assert.equal(world.status, 201);
    const path = '/worlds/' + world.id;
    const credentials = await send(op, path + '/credentials', { generation: 1 });
    assert.equal(credentials.status, 201);
    return {
        pay: (key, amount = 50000) =>
            send(
                credentials.token,
                '/bank/transfers',
                { from: 'acct_001', to: 'acct_002', currency: 'INR', amount_paise: amount },
                key,
            ),
        state: (n = 1) => send(op, path + '/generations/' + n + '/state'),
        reset: () => send(op, path + '/resets', { generation: 1 }),
        verify: () => send(op, path + '/generations/1/verifications', {}),
    };
}
async function together(tasks) {
    const { promise, resolve } = Promise.withResolvers();
    const group = Promise.all(
        tasks.map(async (fn) => {
            await promise;
            return fn();
        }),
    );
    resolve();
    return group;
}
const [a, b, c] = await Promise.all([bank(), bank(), bank()]);
const payments = await together(Array.from({ length: 20 }, () => () => a.pay('shared')));
assert.equal(payments.filter((p) => p.replayed === false).length, 1);
assert.equal(payments.filter((p) => p.replayed === true).length, 19);
const first = await a.state();
assert.equal(first.step, 20);
assert.equal(first.ledger.length, 2);
assert.equal((await a.verify()).matched, true);
const competing = await together([() => b.pay('shared', 700000), () => b.pay('another', 700000)]);
assert.deepEqual(
    competing.map((p) => p.status).sort((a, b) => a - b),
    [201, 409],
);
assert.equal((await b.state()).accounts.acct_001.balance_paise, 300000);
assert.equal((await a.state()).accounts.acct_001.balance_paise, 950000);
const [reset, old] = await together([c.reset, () => c.pay('stale')]);
assert.equal(reset.status, 201);
assert([401, 201].includes(old.status));
assert.equal((await c.state(1)).step, old.status === 201 ? 1 : 0);
assert.equal((await c.state(2)).step, 0);
assert.equal((await c.pay('stale')).status, 401);
console.log('Live concurrency passed · 20 duplicate writes, competing debits, world isolation and reset race');

const inventory = await send(op, '/marketplace/inventory');
const world = await send(op, '/worlds', inventory.definition);
const path = '/worlds/' + world.id;
const tokens = await Promise.all([1, 2].map(() => send(op, path + '/credentials', { generation: 1 })));
const attempts = await together(
    tokens.map(
        ({ token }, i) =>
            () =>
                send(token, '/product/actions/reserve', { record_id: 'sku_01', inputs: { quantity: 1 } }, 'buyer-' + i),
    ),
);
assert.deepEqual(
    attempts.map((r) => r.status).sort((x, y) => x - y),
    [200, 409],
);
assert.equal(attempts.find((r) => r.status === 409).error.code, 'out_of_stock');
const advance = await send(op, path + '/advances', { generation: 1, by_ms: 30000 });
assert.equal(advance.events[0].kind, 'actor_refused');
assert.equal(advance.events[0].reason, 'out_of_stock');
const stock = await send(op, path + '/generations/1/state');
assert.equal(stock.product.data.collections.items.sku_01.available, 0);
assert.equal(stock.product.data.collections.items.sku_01.reserved, 1);
assert.equal(Object.keys(stock.product.receipts).length, 1);
assert.equal((await send(op, path + '/generations/1/verifications', {})).matched, true);
console.log('Inventory race passed · one reservation across two concurrent credentials and a scheduled shopper');

const recording = {
    template: 'product.v1',
    name: 'Private inference',
    product: {
        collections: { runs: { example: { active: true } } },
        actions: {},
        twin: {
            version: '1.0.0',
            routes: [],
            fixtures: [
                {
                    method: 'POST',
                    service: 'model',
                    path: '/v1/responses',
                    body: { messages: [{ role: 'user', content: 'synthetic' }], model: 'demo' },
                    reply: { status: 200, body: { output: [{ text: 'recorded', id: 'test' }], id: 'one' } },
                },
            ],
        },
    },
};
const denied = await send(op, '/library', {
    kind: 'world',
    title: 'Private',
    category: 'Testing',
    description: 'Synthetic example',
    config: recording,
});
assert.equal(denied.status, 422);
assert.match(JSON.stringify(denied.error), /private_fixtures|stay private/);
const captured = await send(op, '/worlds', recording);
assert.equal(captured.status, 201);
const recordedPath = '/worlds/' + captured.id;
const scoped = await send(op, recordedPath + '/credentials', { generation: 1 });
const post = (text) =>
    send(scoped.token, '/twin/model/v1/responses', { model: 'demo', messages: [{ content: text, role: 'user' }] });
assert.equal((await post('wrong')).error.code, 'fixture_mismatch');
assert.equal((await post('synthetic')).output[0].text, 'recorded');
assert.equal((await post('synthetic')).error.code, 'fixture_exhausted');
assert.equal((await send(op, recordedPath + '/generations/1/verifications', {})).matched, true);
console.log('Private JSON replay passed · mismatches, exhaustion, storage order and marketplace protection');
