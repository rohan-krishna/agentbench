// Populate a local operator's private workspace with three inspectable, rewindable cases.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = process.env.AGENTBENCH_URL;
const operator = process.env.AGENTBENCH_OPERATOR_TOKEN;
assert(
    ['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base) && operator,
    'Set AGENTBENCH_URL and AGENTBENCH_OPERATOR_TOKEN for your local instance.',
);

async function request(path, body, status, token = operator, key, method = 'POST') {
    const res = await fetch(base + '/api/v1' + path, {
        method,
        redirect: 'error',
        headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(key && { 'Idempotency-Key': key }),
        },
        body: body && JSON.stringify(body),
    });
    assert.equal(res.status, status, method + ' ' + path);
    if (status !== 204) return res.json();
}

async function showcase(config, snapshot, operation, payload, status, key) {
    const world = await request('/worlds', config, 201);
    const path = '/worlds/' + world.id;
    const generation = { generation: world.generation };
    await request(path + '/snapshots', { ...generation, name: snapshot }, 201);
    const credential = await request(path + '/credentials', generation, 201);
    try {
        await request(operation, payload, status, credential.token, key);
    } finally {
        await request(path + '/credentials/' + credential.key_id, undefined, 204, operator, undefined, 'DELETE');
    }
    const report = await request(path + '/generations/1/verifications', {}, 200);
    assert(report.matched && report.through_step === 1);
    console.log(config.name + ' · ' + base + path);
}

async function product(name) {
    return JSON.parse(await readFile(new URL('./products/' + name + '.json', import.meta.url), 'utf8'));
}

await showcase(
    await product('provisioning'),
    'Before provisioning',
    '/product/actions/provision',
    { record_id: 'team_01', inputs: { seats: 4 } },
    200,
    'provision-01',
);
await showcase(
    await product('orders'),
    'Before refund',
    '/product/actions/refund',
    { record_id: 'ord_01' },
    504,
    'refund-01',
);
await showcase(
    { template: 'banking.v1', name: 'Timeout after commit', scenario: 'timeout_after_commit' },
    'before-payment',
    '/bank/transfers',
    { from: 'acct_001', to: 'acct_002', amount_paise: 50000, currency: 'INR' },
    504,
    'demo-001',
);
