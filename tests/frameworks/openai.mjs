// Isolate the paid credential from framework processes, telemetry and simulation history.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import assert from 'node:assert/strict';

export async function openai(model) {
    assert(['gpt-4.1-mini', 'gpt-4o-mini'].includes(model), 'Choose a supported OpenAI model');
    const key = process.env.OPENAI_KEY_FILE
        ? parseEnv(await readFile(process.env.OPENAI_KEY_FILE, 'utf8')).OPENAI_API_KEY
        : process.env.OPENAI_API_KEY;
    assert(key?.startsWith('sk-'), 'Missing OpenAI API key');
    const local = randomUUID();
    let calls = 0,
        total = 0,
        tokens = 0,
        blocked = false;
    const versions = new Set();
    const server = createServer(async (req, res) => {
        if (
            req.method !== 'POST' ||
            req.url !== '/v1/chat/completions' ||
            req.headers.authorization !== 'Bearer ' + local
        ) {
            res.writeHead(403);
            res.end();
            return;
        }
        try {
            let raw = '';
            for await (const part of req) {
                raw += part;
                if (raw.length > 65536) throw Error();
            }
            const body = JSON.parse(raw);
            if (
                blocked ||
                body.model !== model ||
                ++calls > 4 ||
                body.stream ||
                body.n > 1 ||
                raw.includes(key) ||
                raw.includes(local)
            )
                throw Error();
            delete body.max_tokens;
            const r = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...body, store: false, temperature: 0, max_completion_tokens: 300 }),
                redirect: 'error',
                signal: AbortSignal.timeout(45000),
            });
            const result = await r.json();
            if (!r.ok) {
                console.error('OpenAI', r.status, result.error?.code, result.error?.param);
                if ([401, 403, 429].includes(r.status)) blocked = true;
                res.writeHead(r.status);
                res.end('{"error":{"message":"Provider request failed"}}');
                return;
            }
            if (!result.model?.startsWith(model)) throw Error();
            total++;
            tokens += result.usage.total_tokens;
            versions.add(result.model);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
        } catch {
            res.writeHead(400);
            res.end('{"error":{"message":"Invalid request or provider limit reached"}}');
        }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
        env: {
            MODEL: model,
            MODEL_KEY: local,
            MODEL_URL: 'http://127.0.0.1:' + server.address().port + '/v1',
            AGNO_TELEMETRY: 'false',
            OPENAI_AGENTS_DISABLE_TRACING: '1',
            HF_HUB_DISABLE_TELEMETRY: '1',
        },
        begin() {
            assert(!blocked, 'OpenAI unavailable');
            calls = 0;
            return total;
        },
        verify(start) {
            assert(total - start >= 2, 'Expected a live tool call and a final model response');
        },
        close() {
            server.close();
            console.log('OpenAI', [...versions].join(','), total, 'responses,', tokens, 'tokens');
        },
    };
}
