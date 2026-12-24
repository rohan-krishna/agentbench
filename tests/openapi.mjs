// Exercise the published examples against a disposable server, including actual response shapes.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const base = process.env.AGENTBENCH_URL;
const operator = process.env.AGENTBENCH_OPERATOR_TOKEN;
assert(['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base) && operator);
const doc = await (await fetch(base + '/openapi.json', { redirect: 'error' })).json();
assert.deepEqual(doc, JSON.parse(await readFile(new URL('../public/openapi.json', import.meta.url), 'utf8')));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const schemas = doc.components.schemas;
const seen = new Set();
const bindings = {};
let agent;
function validate(schema, value, context) {
    const valid = ajv.compile({ components: doc.components, ...schema });
    if (!valid(value)) throw Error(context + ' · ' + ajv.errorsText(valid.errors));
}
function ref(value) {
    if (!value.$ref) return value;
    return value.$ref
        .slice(2)
        .split('/')
        .reduce((o, segment) => o[segment], doc);
}
async function check(method, path, status, body, query = '', key) {
    const op = doc.paths[path][method];
    const context = method + ' ' + path;
    const token = op.security[0].Agent ? agent : operator;
    const url = base + '/api/v1' + path.replace(/{(\w+)}/g, (_, field) => encodeURIComponent(bindings[field])) + query;
    if (body) validate(op.requestBody.content['application/json'].schema, body, context + ' input');
    const response = await fetch(url, {
        method,
        redirect: 'error',
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token,
            ...(key && { 'Idempotency-Key': key }),
        },
        body: body && JSON.stringify(body),
    });
    assert.equal(response.status, status, context);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const contract = ref(op.responses[status]);
    seen.add(context);
    if (status === 204) return;
    const value = await response.json();
    const json = contract.content['application/json'];
    validate(json.schema, value, context + ' response');
    if (json.example) assert.deepEqual(value, json.example);
    return value;
}
const get = (path, query = '') => check('get', path, 200, undefined, query);
const post = (path, body, status = 200, key) => check('post', path, status, body, '', key);
const worlds = '/worlds';
const world = '/worlds/{id}';
const generation = world + '/generations/{n}';
const current = { generation: 1 };
const configs = schemas.WorldConfig.examples;
for (const config of configs) {
    await post(worlds + '/previews', config);
    bindings.id = (await post(worlds, config, 201)).id;
    bindings.n = 1;
    await get(worlds);
    await get(world);
    const agentDoc = await get(world + '/openapi');
    const privateNames = [
        'Operator',
        'actor_only',
        'WorldConfig',
        'review_policy',
        'initial_state',
        'guard',
        'ticket_1',
    ];
    for (const name of privateNames)
        assert(!JSON.stringify(agentDoc).includes(name), 'Unexpected field in contract ' + name);
    assert.equal(agentDoc.servers[0].url, base + '/api/v1');
    const operations = new Set();
    function resolveReferences(value) {
        if (!value || typeof value !== 'object') return;
        if (value.$ref)
            assert(
                value.$ref
                    .slice(2)
                    .split('/')
                    .reduce((o, segment) => o?.[segment], agentDoc),
                'Broken reference ' + value.$ref,
            );
        for (const child of Object.values(value)) resolveReferences(child);
    }
    resolveReferences(agentDoc);
    for (const [path, verbs] of Object.entries(agentDoc.paths)) {
        assert(path.startsWith(config.product ? '/product' : '/bank'));
        for (const endpoint of Object.values(verbs)) {
            assert(endpoint.operationId && !operations.has(endpoint.operationId));
            operations.add(endpoint.operationId);
            assert.deepEqual(endpoint.security, [{ Agent: [] }]);
        }
    }
    assert.equal(operations.size, 5);
    const credential = await post(world + '/credentials', current, 201);
    agent = credential.token;
    bindings.key_id = credential.key_id;
    await get(world + '/credentials');
    const snapshot = await post(world + '/snapshots', { ...current, name: 'before' }, 201);
    await get(world + '/snapshots');
    if (config.template === 'banking.v1') {
        bindings.account_id = (await get('/bank/accounts')).accounts[0].id;
        await get('/bank/accounts/{account_id}');
        const transfers = '/bank/transfers';
        await post(transfers, schemas.Payment.example, 504, 'demo-001');
        bindings.transfer_id = (await get(transfers, '?request_key=demo-001')).id;
        await get(transfers + '/{transfer_id}');
        await post(transfers, schemas.Payment.example, 201, 'demo-001');
        await post(transfers, { ...schemas.Payment.example, amount_paise: 150000 }, 202, 'review');
        await post(world + '/scenarios', { ...current, scenario: schemas.Scenario.example });
    } else {
        bindings.collection = 'tickets';
        bindings.action = 'close';
        const input = agentDoc.paths['/product/actions/close'].post.requestBody.content['application/json'].schema;
        validate(input, schemas.ActionRequest.example, 'custom contract input');
        assert.throws(() => validate(input, { record_id: 'ticket_1', inputs: { unexpected: true } }, 'extra input'));
        await get('/product');
        await get('/product/records/{collection}');
        const id = bindings.id;
        bindings.id = 'ticket_1';
        await get('/product/records/{collection}/{id}');
        bindings.id = id;
        await post('/product/actions/{action}', schemas.ActionRequest.example, 200, 'ticket');
        await get('/product/receipts', '?request_key=ticket');
    }
    await post(world + '/advances', { ...current, by_ms: 60000 });
    await get(generation + '/state');
    await get(generation + '/exchanges');
    assert.equal((await post(generation + '/verifications', {})).matched, true);
    await check('delete', world + '/credentials/{key_id}', 204);
    await post(world + '/restores', { ...current, snapshot_id: snapshot.id }, 201);
    await post(world + '/resets', { generation: 2 }, 201);
}
const catalog = await get('/marketplace', '?limit=100');
for (const starter of catalog.items.filter((item) => item.starter)) {
    bindings.id = starter.id;
    const item = await get('/marketplace/{id}');
    const config = item.kind === 'world' ? item.definition : { ...configs[0], script: item.definition };
    await post(worlds + '/previews', config);
    if (starter.id === 'refund-services') {
        const steps = JSON.parse(
            await readFile(new URL('../examples/products/refund.trace.json', import.meta.url), 'utf8'),
        );
        assert.equal((await post('/trace-checks', { config, steps })).matched, true);
    }
}
const draft = {
    title: 'Contract check',
    category: 'Test',
    description: 'Synthetic test',
    kind: 'world',
    config: configs[1],
};
const entry = await post('/library', draft, 201);
bindings.id = entry.id;
await get('/library');
const publication = '/library/{id}/publication';
await post(publication);
try {
    const copy = await post('/marketplace/{id}/copies', undefined, 201);
    bindings.id = copy.id;
    await check('delete', '/library/{id}', 204);
} finally {
    bindings.id = entry.id;
    await check('delete', publication, 200);
    await check('delete', '/library/{id}', 204);
}
for (const [path, operations] of Object.entries(doc.paths)) {
    for (const method of Object.keys(operations))
        assert(seen.has(method + ' ' + path), 'Missing ' + method + ' ' + path);
}
console.log(seen.size + ' OpenAPI operations passed with request and response validation.');
