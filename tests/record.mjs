import { responseSession } from '../examples/responses.mjs';
import { recording, learnUpdate } from '../examples/record.mjs';
import { gateway } from '../examples/gateway.mjs';
import { control } from './frameworks/control.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const servers = [];
const base = process.env.AGENTBENCH_URL;
const secret = randomUUID(),
    upstreamKey = randomUUID();
async function listen(server) {
    servers.push(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + server.address().port;
}
async function useWorld(config, fn) {
    const path = '/worlds/' + (await control('/worlds', config)).id;
    const cred = await control(path + '/credentials', { generation: 1 });
    try {
        await fn(cred.token);
        const history = path + '/generations/1';
        assert((await control(history + '/verifications', {})).matched);
        assert(!JSON.stringify(await control(history + '/exchanges')).includes('sensitive-value'));
    } finally {
        await control(path + '/credentials/' + cred.key_id, undefined, 'DELETE');
    }
}
function call(url, token, method = 'GET', body) {
    return fetch(url, {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
        redirect: 'error',
    });
}
const item = { id: 'a1', status: 'new', units: 2 };
const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer ' + upstreamKey);
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Hi"}}]}\r');
        res.end('\n\r\ndata: [DONE]\n\n');
        return;
    }
    if (req.url === '/private') {
        res.end(JSON.stringify({ access_token: upstreamKey, contact: 'sensitive-value' }));
        return;
    }
    if (req.method === 'PATCH') Object.assign(item, JSON.parse(raw));
    res.end(JSON.stringify(item));
});
try {
    const session = responseSession();
    const question = [{ role: 'user', content: 'Find the total' }];
    const output = [{ type: 'function_call', name: 'query', call_id: 'c1' }];
    const continuation = {
        previous_response_id: 'resp1',
        input: [{ type: 'function_call_output', call_id: 'c1', output: '519' }],
    };
    const frame = 'data: ' + JSON.stringify({ type: 'response.completed', response: { id: 'resp1', output } }) + '\n\n';
    const source = new ReadableStream({
        start(controller) {
            controller.enqueue(Buffer.from(frame.slice(0, 12)));
            controller.enqueue(Buffer.from(frame.slice(12)));
            controller.close();
        },
    });
    let forwarded = '';
    await session.stream(question, source, { write: (chunk) => (forwarded += chunk), end() {} });
    assert.equal(forwarded, frame);
    assert.deepEqual(session.expand(continuation).input, [...question, ...output, ...continuation.input]);
    assert.throws(() => responseSession().expand(continuation), /Unknown response/);
    const origin = await listen(server);
    const endpoint = '/items/a1';
    const capture = recording({
        origin,
        secret,
        upstreamKey,
        service: 'stock',
        allow: ['GET ' + endpoint, 'PATCH ' + endpoint],
    });
    const url = await listen(capture.server);
    assert.equal((await call(url + endpoint, 'bad')).status, 401);
    assert.equal((await call(url + endpoint + '?api_key=secret', secret, 'DELETE')).status, 403);
    assert.equal((await call(url + endpoint + '?api_key=secret', secret)).status, 400);
    for (const method of ['GET', 'PATCH', 'GET'])
        await (await call(url + endpoint, secret, method, method === 'PATCH' ? { units: 8 } : undefined)).json();
    const dynamic = learnUpdate(capture.world());
    assert((await control('/trace-checks', { config: dynamic, steps: capture.trace() })).matched);
    await useWorld(dynamic, async (token) => {
        const target = base + '/api/v1/twin/stock' + endpoint;
        assert.equal((await (await call(target, token, 'PATCH', { units: 31 })).json()).units, 31);
        assert.equal((await (await call(target, token)).json()).units, 31);
    });
    const privateCapture = recording({
        origin,
        secret,
        upstreamKey,
        service: 'private',
        redact: ['contact'],
        allow: ['POST /private'],
    });
    const privateUrl = await listen(privateCapture.server);
    const fields = { profile: { password: 'sensitive-value', contact: 'sensitive-value' }, text: 'Bearer ' + secret };
    await (await call(privateUrl + '/private', secret, 'POST', fields)).json();
    const clean = privateCapture.world();
    for (const v of ['sensitive-value', secret, upstreamKey]) assert(!JSON.stringify(clean).includes(v));
    await useWorld(clean, async (token) => {
        const target = base + '/api/v1/twin/private/private';
        assert.equal((await call(target, token, 'POST', { ...fields, extra: true })).status, 409);
        assert.equal((await call(target, token, 'POST', fields)).status, 200);
    });
    const route = '/v1/chat/completions';
    const allow = ['POST ' + route];
    const stream = recording({
        origin: process.env.LIVE_STREAM === '1' ? 'http://127.0.0.1:18531' : origin,
        secret,
        upstreamKey,
        service: 'model',
        allow,
    });
    const input = {
        model: process.env.MODEL || 'qwen2.5:7b',
        messages: [{ role: 'user', content: 'Reply with only Hi.' }],
        temperature: 0,
        stream: true,
    };
    const read = async (origin) => {
        const r = await call(origin + route, secret, 'POST', input);
        assert.match(r.headers.get('content-type'), /text\/event-stream/);
        const events = (await r.text())
            .split(/\r?\n/)
            .filter((s) => s.startsWith('data:'))
            .map((s) => s.slice(5).trim());
        assert.equal(events.pop(), '[DONE]');
        return events.map((v) => JSON.parse(v).choices[0].delta.content || '').join('');
    };
    const actual = await read(await listen(stream.server));
    assert(actual.length > 0);
    await useWorld(stream.world(), async (token) => {
        const replay = gateway({
            base,
            service: 'model',
            clients: { demo: { mode: 'bearer', token, secret, allow, modelStreams: true } },
        });
        assert.equal(await read(await listen(replay)), actual);
    });
    console.log(
        'Recorder passed · dynamic update, private fields, trace and streaming replay',
        process.env.LIVE_STREAM === '1' ? '(live)' : '',
    );
} finally {
    for (const s of servers) {
        s.close();
        s.closeAllConnections();
    }
}
