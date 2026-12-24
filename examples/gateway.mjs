// Optional local protocol adapter. Only a trusted operator supplies routes and credentials.
import { createServer } from 'node:http';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

function equal(a, b) {
    if (!a || !b) return false;
    const x = Buffer.from(a),
        y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
}
function sign(key, ...parts) {
    const h = createHmac('sha256', key);
    for (const part of parts) h.update(part);
    return h.digest('hex');
}
function reply(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
}
function localWebhook(url) {
    return /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/[A-Za-z0-9_/-]+$/.test(url) && Number(new URL(url).port) > 1023;
}
function permits(pattern, path) {
    const parts = pattern.split('/');
    const actual = path.split('/');
    return parts.length === actual.length && parts.every((k, i) => k.startsWith(':') || k === actual[i]);
}

export function gateway({ base, service, clients, operator }) {
    if (!['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base) || !/^[-a-zA-Z0-9_]{1,64}$/.test(service))
        throw Error('Choose a loopback simulator and one service.');
    const sessions = new Map(),
        nonces = new Map(),
        listeners = new Map(),
        published = new Set();
    const modes = ['oauth', 'signed', 'bearer'];
    const accounts = Object.entries(clients);
    for (const [id, c] of accounts) {
        if (
            !/^[\w-]+$/.test(id) ||
            !modes.includes(c.mode) ||
            !c.token ||
            (c.clock &&
                (!operator ||
                    !/^[a-f0-9-]{36}$/.test(c.clock.world) ||
                    !Number.isSafeInteger(c.clock.generation) ||
                    !c.clock.actor ||
                    !c.clock.action ||
                    !Array.isArray(c.clock.fields) ||
                    (c.clock.interval && (!Number.isSafeInteger(c.clock.interval) || c.clock.interval < 1000)))) ||
            !c.secret ||
            c.secret.length < 16 ||
            !c.allow?.length ||
            (c.webhook && (!localWebhook(c.webhook) || !c.webhookKey)) ||
            accounts.some(([other, v]) => other !== id && v.secret === c.secret)
        )
            throw Error('Invalid gateway client configuration');
        listeners.set(c, new Set());
    }
    function authenticate(req, raw) {
        const auth = req.headers.authorization || '';
        if (auth.startsWith('Bearer ')) {
            const token = auth.slice(7);
            const session = sessions.get(token);
            if (session && session.until > Date.now()) return session.client;
            return accounts.find(([, c]) => c.mode === 'bearer' && equal(c.secret, token))?.[1];
        }
        const id = req.headers['x-client-id'];
        const c = accounts.find(([name]) => name === id)?.[1];
        const time = req.headers['x-timestamp'],
            sig = req.headers['x-signature'];
        if (
            c?.mode !== 'signed' ||
            !/^\d{10}$/.test(time) ||
            Math.abs(Date.now() / 1000 - Number(time)) > 300 ||
            nonces.has(sig)
        )
            return;
        const expected = sign(c.secret, time + '\n' + req.method + '\n' + req.url + '\n', raw);
        if (!equal(expected, sig)) return;
        nonces.set(sig, Date.now() + 601000);
        return c;
    }
    function grant(req, res, raw) {
        const body = new URLSearchParams(raw.toString());
        const basic = req.headers.authorization?.startsWith('Basic ')
            ? Buffer.from(req.headers.authorization.slice(6), 'base64').toString()
            : null;
        const id = basic ? basic.split(':')[0] : body.get('client_id');
        const secret = basic ? basic.slice(id.length + 1) : body.get('client_secret');
        const client = accounts.find(([name]) => name === id)?.[1];
        if (client?.mode !== 'oauth' || !equal(client.secret, secret))
            return reply(res, 401, { error: 'invalid_client' });
        if (body.get('grant_type') !== 'client_credentials')
            return reply(res, 400, { error: 'unsupported_grant_type' });
        if (body.has('scope')) return reply(res, 400, { error: 'invalid_scope' });
        if (sessions.size >= 1024) return reply(res, 429, { error: 'too_many_tokens' });
        const token = randomUUID();
        sessions.set(token, { client, until: Date.now() + 300000 });
        reply(res, 200, { access_token: token, token_type: 'Bearer', expires_in: 300 });
    }
    async function deliver(client, event) {
        const payload = JSON.stringify(event);
        for (const stream of listeners.get(client)) {
            if (!stream.write('id: ' + event.id + '\nevent: change\ndata: ' + payload + '\n\n')) stream.end();
        }
        if (!client.webhook) return;
        for (let i = 0; i < 3; i++) {
            try {
                const ack = await fetch(client.webhook, {
                    method: 'POST',
                    redirect: 'error',
                    body: payload,
                    signal: AbortSignal.timeout(2500),
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Event-Id': event.id,
                        'X-Signature': sign(client.webhookKey, payload),
                    },
                });
                await ack.body?.cancel();
                if (ack.ok) return;
            } catch {
                /* Failed local delivery. Retry with the same event ID. */
            }
            await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** i));
        }
        console.error('Webhook delivery failed', event.id);
    }
    async function handle(req, res) {
        for (const [key, s] of sessions) if (s.until <= Date.now()) sessions.delete(key);
        for (const [key, until] of nonces) if (until <= Date.now()) nonces.delete(key);
        const path = req.url.split('?')[0];
        if (
            !/^\/(?:[a-z0-9_.-]+\/)*[a-z0-9_.-]+$/i.test(path) ||
            path.split('/').some((k) => k === '.' || k === '..') ||
            req.url.includes('#')
        )
            return reply(res, 400, { error: 'invalid_path' });
        const chunks = [];
        let length = 0;
        for await (const chunk of req) {
            length += chunk.length;
            if (length > 65536) return reply(res, 413, { error: 'too_large' });
            chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks);
        if (req.method === 'POST' && req.url === '/oauth/token') return grant(req, res, raw);
        const client = authenticate(req, raw);
        if (!client) return reply(res, 401, { error: 'invalid_credentials' });
        if (
            !client.allow.some((rule) => {
                const [method, pattern] = rule.split(' ');
                return method === req.method && permits(pattern, path);
            })
        )
            return reply(res, 403, { error: 'forbidden' });
        if (req.method === 'GET' && path === '/events') {
            const streams = listeners.get(client);
            if (streams.size >= 16) return reply(res, 429, { error: 'stream_limit' });
            res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
            res.write(': connected\n\n');
            streams.add(res);
            res.once('close', () => streams.delete(res));
            return;
        }
        const key = req.headers['idempotency-key'] || randomUUID();
        const response = await fetch(base + '/api/v1/twin/' + service + req.url, {
            method: req.method,
            headers: {
                Authorization: 'Bearer ' + client.token,
                Accept: 'application/json',
                'Content-Type': req.headers['content-type'] || 'application/json',
                'Idempotency-Key': key,
            },
            body: raw.length ? raw : undefined,
            signal: AbortSignal.timeout(15000),
            redirect: 'error',
        });
        const result = response.status === 204 ? null : await response.json();
        if (client.modelStreams && response.ok && Array.isArray(result?.agentbench_sse)) {
            res.writeHead(response.status, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
            for (const { type, data } of result.agentbench_sse) {
                if (type && !/^[\w.-]+$/.test(type)) return res.destroy();
                res.write(
                    (type ? 'event: ' + type + '\n' : '') +
                        'data: ' +
                        (data === '[DONE]' ? data : JSON.stringify(data)) +
                        '\n\n',
                );
                await new Promise((resolve) => setImmediate(resolve));
                if (res.destroyed) return;
            }
            return res.end();
        }
        reply(res, response.status, result);
        if (response.ok && req.method !== 'GET') {
            const eventId = sign(client.secret, key);
            if (published.has(eventId)) return;
            published.add(eventId);
            void deliver(client, { id: eventId, method: req.method, path, status: response.status, data: result });
        }
    }
    const server = createServer((req, res) =>
        handle(req, res).catch(() => {
            if (!res.headersSent) reply(res, 502, { error: 'simulator_unavailable' });
            else res.destroy();
        }),
    );
    // Advance only explicitly assigned worlds. Operator access never travels through the public client routes.
    const active = new Set();
    server.advance = async (id, by_ms) => {
        const client = clients[id];
        const clock = client?.clock;
        if (!clock || active.has(clock.world)) throw Error('Clock unavailable');
        active.add(clock.world);
        try {
            const r = await fetch(base + '/api/v1/worlds/' + clock.world + '/advances', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + operator, 'Content-Type': 'application/json' },
                body: JSON.stringify({ generation: clock.generation, by_ms }),
                redirect: 'error',
                signal: AbortSignal.timeout(15000),
            });
            if (!r.ok) throw Error('Clock refused ' + r.status);
            const { events } = await r.json();
            for (const event of events) {
                if (event.kind !== 'record_changed' || event.actor !== clock.actor || event.action !== clock.action)
                    continue;
                const eventId = sign(client.secret, JSON.stringify([clock.world, clock.generation, event]));
                if (published.has(eventId)) continue;
                published.add(eventId);
                const data = Object.fromEntries(
                    clock.fields.filter((k) => Object.hasOwn(event.after, k)).map((k) => [k, event.after[k]]),
                );
                await deliver(client, {
                    id: eventId,
                    action: event.action,
                    record_id: event.record_id,
                    at: event.at,
                    data,
                });
            }
        } finally {
            active.delete(clock.world);
        }
    };
    const timers = [];
    server.once('listening', () => {
        for (const [id, { clock }] of accounts)
            if (clock?.interval) {
                const timer = setInterval(() => {
                    if (active.has(clock.world)) return;
                    server.advance(id, clock.interval).catch(() => {
                        clearInterval(timer);
                        console.error('Clock stopped', id);
                    });
                }, clock.interval);
                timers.push(timer);
            }
    });
    server.once('close', () => timers.forEach(clearInterval));
    return server;
}

if (import.meta.main) {
    const config = JSON.parse(await readFile(process.argv[2], 'utf8'));
    const clients = Object.fromEntries(
        Object.entries(config.clients).map(([name, c]) => [
            name,
            {
                ...c,
                token: process.env[c.tokenEnv],
                secret: process.env[c.secretEnv],
                webhookKey: process.env[c.webhookKeyEnv],
            },
        ]),
    );
    const server = gateway({ ...config, clients, operator: process.env.AGENTBENCH_OPERATOR_TOKEN });
    server.listen(config.port || 0, '127.0.0.1', () =>
        console.log('Local service http://127.0.0.1:' + server.address().port),
    );
}
