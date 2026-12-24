import { gateway } from '../examples/gateway.mjs';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const base = process.env.AGENTBENCH_URL;
assert(['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base));
const world = JSON.parse(await readFile(new URL('../examples/products/refund.twin.json', import.meta.url)));
async function control(path, body) {
    const r = await fetch(base + '/api/v1' + path, {
        method: body ? 'POST' : 'DELETE',
        headers: {
            Authorization: 'Bearer ' + process.env.AGENTBENCH_OPERATOR_TOKEN,
            'Content-Type': 'application/json',
        },
        body: body && JSON.stringify(body),
        redirect: 'error',
    });
    assert(r.ok);
    if (body) return r.json();
}
const cleanup = [];
const worlds = [];
async function tenant() {
    const { id } = await control('/worlds', world);
    worlds.push(id);
    const path = '/worlds/' + id + '/credentials';
    const cred = await control(path, { generation: 1 });
    cleanup.push(() => control(path + '/' + cred.key_id));
    return cred.token;
}
function listen(server) {
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () => {
            cleanup.push(() => {
                server.close();
                server.closeAllConnections();
            });
            resolve('http://127.0.0.1:' + server.address().port);
        }),
    );
}
const callbacks = [];
const webhookKey = randomUUID();
const signature = (key, s) => createHmac('sha256', key).update(s).digest('hex');
const hook = createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    assert.equal(req.headers['x-signature'], signature(webhookKey, data));
    callbacks.push(JSON.parse(data));
    res.writeHead(callbacks.length === 1 ? 503 : 200);
    res.end();
});
try {
    const webhook = (await listen(hook)) + '/notify';
    const secret = randomUUID(),
        signedKey = randomUUID();
    const clients = {
        teamA: {
            mode: 'oauth',
            secret,
            token: await tenant(),
            clock: { world: worlds[0], generation: 1, actor: 'mailer', action: 'notify', fields: ['notified'] },
            webhook,
            webhookKey,
            allow: ['POST /v2/orders/:id/refund', 'GET /events', 'GET /v2/orders/:id'],
        },
        teamB: { mode: 'signed', secret: signedKey, token: await tenant(), allow: ['GET /v2/orders/:id'] },
    };
    const server = gateway({ base, service: 'store', clients, operator: process.env.AGENTBENCH_OPERATOR_TOKEN });
    const url = await listen(server);
    const auth = await fetch(url + '/oauth/token', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from('teamA:' + secret).toString('base64') },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
    });
    assert.equal(auth.status, 200);
    const headers = { Authorization: 'Bearer ' + (await auth.json()).access_token, 'Idempotency-Key': 'single' };
    const path = '/v2/orders/ord_01';
    const stream = await fetch(url + '/events', { headers, signal: AbortSignal.timeout(5000) });
    const reader = stream.body.getReader();
    await reader.read();
    for (let i = 0; i < 2; i++) {
        const response = await fetch(url + path + '/refund', { method: 'POST', headers });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).status, 'refunded');
    }
    const event = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    assert.match(event, /event: change/);
    const time = String(Math.floor(Date.now() / 1000));
    const signed = {
        'X-Client-Id': 'teamB',
        'X-Timestamp': time,
        'X-Signature': signature(signedKey, time + '\nGET\n' + path + '\n'),
    };
    assert.equal((await (await fetch(url + path, { headers: signed })).json()).status, 'paid');
    assert.equal((await fetch(url + path, { headers: signed })).status, 401);
    assert.equal((await fetch(url + path, { headers: { ...signed, 'X-Signature': 'invalid' } })).status, 401);
    assert.equal((await fetch(url + path, { method: 'DELETE', headers })).status, 403);
    assert.equal((await fetch(url + path)).status, 401);
    for (let i = 0; i < 25 && callbacks.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(callbacks.length, 2);
    assert.deepEqual(callbacks[0], callbacks[1]);
    assert(event.includes(callbacks[0].id));
    await server.advance('teamA', 29999);
    assert.equal(callbacks.length, 2);
    await server.advance('teamA', 1);
    await server.advance('teamA', 1);
    assert.equal(callbacks.length, 3);
    assert.equal(callbacks[2].action, 'notify');
    assert.deepEqual(callbacks[2].data, { notified: true });
    console.log('Gateway passed: OAuth, signed requests, isolation, policy, SSE and webhook retry.');
} finally {
    for (const fn of cleanup.reverse()) await fn();
}
