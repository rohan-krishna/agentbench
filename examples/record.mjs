// Explicit loopback upstream and exact synthetic routes only. Never forward incoming credentials.
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { timingSafeEqual } from 'node:crypto';

const sensitive =
    /password|passwd|authorization|cookie|secret|token(?!s)|credential|api[-_]?key|private[-_]?key|signature|session[-_]?id/i;
const mask = '[REDACTED]';
function scrub(value, keys, ignore, path = '', fields = []) {
    if (typeof value === 'string') {
        let safe = value.replace(/(?:Bearer|Basic)\s+[^\s",]+|sk-[a-zA-Z0-9_-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+/gi, mask);
        for (const key of keys) if (key) safe = safe.replaceAll(key, mask);
        if (safe !== value && path) ignore?.push(path);
        return safe;
    }
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v, i) => scrub(v, keys, ignore, path + '/' + i, fields));
    return Object.fromEntries(
        Object.entries(value).map(([k, v]) => {
            const pointer = path + '/' + k.replaceAll('~', '~0').replaceAll('/', '~1');
            if (sensitive.test(k) || fields.includes(k)) {
                ignore?.push(pointer);
                return [k, mask];
            }
            return [k, scrub(v, keys, ignore, pointer, fields)];
        }),
    );
}
export function recording({ origin, service, allow, secret, upstreamKey, redact = [] }) {
    if (
        !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ||
        Number(new URL(origin).port) < 1024 ||
        !secret ||
        secret.length < 16 ||
        !/^\w{1,64}$/.test(service) ||
        !allow?.length ||
        allow.some((route) => !/^([A-Z]+) \/[\w./-]+$/.test(route))
    )
        throw Error('Invalid recorder configuration');
    const keys = [secret, upstreamKey];
    const fixtures = [];
    let incomplete = false;
    function world() {
        if (incomplete || !fixtures.length || fixtures.includes(null)) throw Error('No complete capture');
        const config = {
            template: 'product.v1',
            name: 'Captured ' + service,
            product: {
                collections: { runs: { example: { active: true } } },
                actions: {},
                twin: { version: '1.0.0', routes: [], fixtures },
            },
        };
        const serialized = JSON.stringify(config);
        if (keys.some((key) => key && serialized.includes(key)))
            throw Error('Sensitive content remains in the capture');
        if (Buffer.byteLength(serialized) > 65536) throw Error('Recording too large. Split the scenario.');
        return config;
    }
    function trace() {
        return world().product.twin.fixtures.map(({ reply, ignore: _ignore, ...request }) => ({ request, ...reply }));
    }
    const server = createServer(async (req, res) => {
        const auth = Buffer.from(req.headers.authorization || '');
        const wanted = Buffer.from('Bearer ' + secret);
        if (auth.length !== wanted.length || !timingSafeEqual(auth, wanted)) {
            res.writeHead(401);
            res.end();
            return;
        }
        const path = req.url.split('?')[0];
        if (
            !/^\/[\w./-]+$/.test(path) ||
            path.split('/').some((p) => p === '..' || p === '.') ||
            !allow.includes(req.method + ' ' + path) ||
            fixtures.length >= 64
        ) {
            res.writeHead(403);
            res.end();
            return;
        }
        const params = new URLSearchParams(req.url.split('?').slice(1).join('?'));
        if (
            [...params].some(
                ([k, v]) =>
                    sensitive.test(k) ||
                    redact.includes(k) ||
                    scrub(k, keys) !== k ||
                    scrub(v, keys) !== v ||
                    params.getAll(k).length !== 1,
            )
        ) {
            res.writeHead(400);
            res.end();
            return;
        }
        const slot = fixtures.push(null) - 1;
        try {
            let raw = '';
            req.setEncoding('utf8');
            for await (const part of req) {
                raw += part;
                if (Buffer.byteLength(raw) > 65536) throw Error('Body too large');
            }
            const body = raw ? JSON.parse(raw) : null;
            const headers = { 'Content-Type': 'application/json' };
            if (upstreamKey) headers.Authorization = 'Bearer ' + upstreamKey;
            if (req.headers['idempotency-key']) headers['Idempotency-Key'] = req.headers['idempotency-key'];
            const response = await fetch(origin + req.url, {
                method: req.method,
                headers,
                redirect: 'error',
                signal: AbortSignal.timeout(120000),
                body: raw || undefined,
            });
            const stream = response.headers.get('content-type')?.startsWith('text/event-stream');
            const ignore = [];
            const captured = scrub(body, keys, ignore, '', redact);
            let result;
            if (stream) {
                res.writeHead(response.status, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
                const frames = [];
                let pending = '',
                    size = 0;
                for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
                    size += chunk.length;
                    if (size > 65536) throw Error('Stream exceeds capture limit');
                    if (!res.write(chunk)) await once(res, 'drain');
                    pending += chunk;
                    const events = pending.split(/\r?\n\r?\n/);
                    pending = events.pop();
                    for (const event of events) {
                        const lines = event.split(/\r?\n/);
                        const data = lines
                            .filter((v) => v.startsWith('data:'))
                            .map((v) => v.slice(5).trim())
                            .join('\n');
                        if (!data) continue;
                        const type = lines
                            .find((v) => v.startsWith('event:'))
                            ?.slice(6)
                            .trim();
                        if (type && !/^[\w.-]+$/.test(type)) throw Error('Unknown SSE type');
                        frames.push({ type, data: data === '[DONE]' ? data : scrub(JSON.parse(data), keys) });
                    }
                }
                if (pending.trim() || !frames.length) throw Error('Incomplete stream');
                result = { agentbench_sse: frames };
            } else {
                let data = '';
                if (response.body)
                    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
                        data += chunk;
                        if (Buffer.byteLength(data) > 65536) throw Error('Response exceeds capture limit');
                    }
                result = data ? JSON.parse(data) : null;
                res.writeHead(response.status, { 'Content-Type': 'application/json' });
                res.write(data);
            }
            fixtures[slot] = {
                service,
                method: req.method,
                path,
                query: Object.fromEntries(params),
                body: captured,
                ignore,
                reply: { status: response.status, body: scrub(result, keys, undefined, '', redact) },
            };
            res.end();
        } catch {
            incomplete = true;
            if (res.headersSent) res.destroy();
            else {
                res.writeHead(502);
                res.end();
            }
        }
    });
    return { server, world, trace };
}

if (import.meta.main) {
    const [file, output] = process.argv.slice(2);
    if (!output) throw Error('Supply the configuration path and a new output file');
    const config = JSON.parse(await readFile(file, 'utf8'));
    const capture = recording({ ...config, secret: process.env.CAPTURE_KEY, upstreamKey: process.env.UPSTREAM_KEY });
    capture.server.listen(config.port || 0, '127.0.0.1', () =>
        console.log('Recorder http://127.0.0.1:' + capture.server.address().port),
    );
    process.once('SIGINT', () =>
        capture.server.close(async () => {
            const save = (file, data) => writeFile(file, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
            await save(output, config.learnUpdate ? learnUpdate(capture.world()) : capture.world());
            await save(output + '.trace.json', capture.trace());
        }),
    );
}

// Infer only a directly observed, flat field assignment. Verify more complex business rules with the trace.
export function learnUpdate({
    product: {
        twin: { fixtures },
    },
}) {
    const [before, patch, after] = fixtures;
    const invalid = () => {
        throw Error('Expected GET, PATCH and confirming GET of the same flat record');
    };
    if (
        fixtures.length !== 3 ||
        before.method !== 'GET' ||
        patch.method !== 'PATCH' ||
        after.method !== 'GET' ||
        fixtures.some(
            (f) =>
                f.path !== before.path ||
                f.service !== before.service ||
                f.reply.status !== 200 ||
                f.ignore.length ||
                Object.keys(f.query).length ||
                JSON.stringify(f).includes(mask),
        )
    )
        invalid();
    const { id, ...fields } = before.reply.body;
    const valid = (k) => /^[\w-]{1,64}$/.test(k) && !['constructor', 'prototype', '__proto__'].includes(k);
    const changes = Object.keys(patch.body);
    const kind = (v) =>
        Number.isSafeInteger(v) ? 'integer' : ['string', 'boolean'].includes(typeof v) ? typeof v : null;
    if (
        typeof id !== 'string' ||
        !valid(id) ||
        !before.path.endsWith('/' + id) ||
        !changes.length ||
        Object.keys(fields).some((k) => !valid(k) || !kind(fields[k])) ||
        changes.some(
            (k) => !Object.hasOwn(fields, k) || kind(fields[k]) !== kind(patch.body[k]) || fields[k] === patch.body[k],
        )
    )
        invalid();
    const expected = { id, ...fields, ...patch.body };
    for (const row of [patch.reply.body, after.reply.body]) {
        if (
            Object.keys(row).length !== Object.keys(expected).length ||
            Object.keys(expected).some((k) => row[k] !== expected[k])
        )
            invalid();
    }
    const route = {
        path: before.path.slice(0, -id.length) + '{id}',
        service: before.service,
        collection: 'records',
        status: 200,
        output: Object.fromEntries(Object.keys(expected).map((k) => [k, k])),
    };
    return {
        name: 'Observed update',
        template: 'product.v1',
        product: {
            collections: { records: { [id]: fields } },
            actions: {
                update: {
                    description: 'Assign the observed fields',
                    collection: 'records',
                    inputs: Object.fromEntries(changes.map((k) => [k, kind(fields[k])])),
                    changes: changes.map((field) => ({ field, op: 'set', value: { input: field } })),
                },
            },
            twin: {
                version: '1.0.0',
                routes: [
                    { ...route, method: 'GET' },
                    {
                        ...route,
                        method: 'PATCH',
                        action: 'update',
                        required: changes,
                        input: Object.fromEntries(changes.map((k) => [k, k])),
                    },
                ],
            },
        },
    };
}
