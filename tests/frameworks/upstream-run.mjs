import { control } from './control.mjs';
import { recording } from '../../examples/record.mjs';
import { requiredTool } from './required-tools.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const referenceOnly = process.argv.includes('--reference-only') || process.argv.includes('--fetch');
const base = process.env.AGENTBENCH_URL;
const operator = process.env.AGENTBENCH_OPERATOR_TOKEN;
const model = process.env.MODEL || 'qwen2.5:7b';
const llm = process.env.MODEL_URL || 'http://127.0.0.1:18531/v1';
assert(/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(llm));
if (!referenceOnly) assert(operator && ['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base));
const sources = JSON.parse(await readFile(cwd + 'sources.json'));
for (const { url, file, sha256 } of sources) {
    const target = cwd + '.upstream/' + file;
    if (process.argv.includes('--fetch')) {
        const r = await fetch(url, { redirect: 'error' });
        assert(r.ok);
        const data = Buffer.from(await r.arrayBuffer());
        assert.equal(createHash('sha256').update(data).digest('hex'), sha256);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, data);
    }
    assert.equal(
        createHash('sha256')
            .update(await readFile(target))
            .digest('hex'),
        sha256,
    );
}
if (process.argv.includes('--fetch')) process.exit(0);
const python = '.venv/bin/python';
const cases = {
    langchain: [
        [python, 'upstream.py', 'sql'],
        [/\b79\b/, /west/i, /\b18\b/],
    ],
    langgraph: [
        [python, 'upstream.py', 'graph'],
        [/billing/i, /BX707/],
    ],
    pydantic: [
        [python, '.upstream/examples/pydantic_ai_examples/bank_support.py'],
        [/123\.45.*block_card=False/, /block_card=False/, /block_card=True/],
    ],
    vercel: [
        ['node', 'upstream.mjs'],
        [/BZ204/, /\b59\b/],
    ],
    laravel: [
        ['php', 'upstream.php'],
        [/invoice|billing|charge/i, /164/],
    ],
};
async function listen(server) {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + server.address().port;
}
async function run(name, url, key) {
    const [[command, ...args], checks] = cases[name];
    const env = {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        MODEL: model,
        OPENAI_BASE_URL: url,
        OPENAI_API_KEY: key,
        HTTP_PROXY: 'http://127.0.0.1:9',
        HTTPS_PROXY: 'http://127.0.0.1:9',
        NO_PROXY: '127.0.0.1',
        PYTHONDONTWRITEBYTECODE: '1',
    };
    const child = spawn(command, args, { cwd, env, timeout: 360000, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '',
        error = '';
    child.stdout.on('data', (v) => (output += v));
    child.stderr.on('data', (v) => (error += v));
    const code = await new Promise((resolve, reject) => {
        child.once('close', resolve);
        child.once('error', reject);
    });
    if (code !== 0 || checks.some((c) => !c.test(output)))
        throw Error((output.slice(-340) + ' ' + error.slice(-840)).replaceAll(key, '[secret]'));
    return output.trim();
}

async function exercise(name) {
    let requests = 0;
    const key = randomUUID();
    const ref = createServer(async (req, res) => {
        try {
            let text = '';
            for await (const chunk of req) text += chunk;
            const body = JSON.parse(text);
            let result;
            assert.equal(req.headers.authorization, 'Bearer ' + key);
            assert(['/v1/responses', '/v1/chat/completions'].includes(req.url));
            if (body.tool_choice === 'required' && req.url === '/v1/responses') {
                result = await requiredTool(llm, model, body);
            } else {
                const r = await fetch(llm + req.url.slice(3), {
                    method: 'POST',
                    redirect: 'error',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...body, model, temperature: 0 }),
                });
                if (!r.ok) throw Error('Local model ' + r.status + ' ' + (await r.text()).slice(0, 250));
                result = await r.json();
            }
            requests++;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
        } catch (e) {
            console.error(name, e.message.replaceAll(key, '[secret]'));
            res.writeHead(400);
            res.end('{}');
        }
    });
    const origin = await listen(ref);
    try {
        await run(name, origin + '/v1', key);
        assert(requests >= 2);
        console.log(name, 'reference passed', requests, 'requests');
        if (referenceOnly) return;
        requests = 0;
        const secret = randomUUID();
        const recorder = recording({
            origin,
            service: 'model',
            secret,
            upstreamKey: key,
            allow: ['POST /v1/chat/completions', 'POST /v1/responses'],
        });
        const url = await listen(recorder.server);
        try {
            const second = await run(name, url + '/v1', secret);
            const observed = recorder.world().product.twin.fixtures;
            assert.equal(observed.length, requests);
            console.log(name, 'live inference via recorder passed', observed.length);
            // Replay the second live run, including the tool call IDs generated during it.
            await compare(name, second, observed, secret);
        } finally {
            recorder.server.close();
        }
    } finally {
        if (ref.listening) ref.close();
    }
}

async function compare(name, live, fixtures, key) {
    const config = {
        name: 'Upstream ' + name,
        template: 'product.v1',
        product: {
            collections: { runs: { demo: { suite: name } } },
            actions: {},
            twin: { version: '1.0.0', routes: [], fixtures },
        },
    };
    assert(!JSON.stringify(config).includes(key));
    const world = await control('/worlds', config);
    const path = '/worlds/' + world.id;
    const cred = await control(path + '/credentials', { generation: 1 });
    try {
        const replay = await run(name, base + '/api/v1/twin/model/v1', cred.token);
        assert.equal(replay, live);
        const history = path + '/generations/1';
        const state = await control(history + '/state');
        assert.equal(state.step, fixtures.length);
        assert.equal(
            Object.values(state.product.fixture_steps).reduce((a, b) => a + b, 0),
            fixtures.length,
        );
        assert((await control(history + '/verifications', {})).matched);
        console.log(name, 'AgentBench replay passed', state.step, 'requests, identical output');
    } finally {
        await control(path + '/credentials/' + cred.key_id, undefined, 'DELETE');
    }
}
for (const name of process.env.ONLY?.split(',') ?? Object.keys(cases)) {
    assert(Object.hasOwn(cases, name), 'Unknown suite ' + name);
    try {
        await exercise(name);
    } catch (e) {
        console.error(name, e.message);
        process.exitCode = 1;
    }
}
