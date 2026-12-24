import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
const bin = fileURLToPath(new URL('../../target/release/agentbench-mcp', import.meta.url));
const child = spawn(bin, [], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: {
        AGENTBENCH_BANK_URL: process.env.AGENTBENCH_BANK_URL,
        AGENTBENCH_AGENT_TOKEN: process.env.AGENTBENCH_AGENT_TOKEN,
    },
});
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const write = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
async function rpc(id, method, params) {
    write({ id, method, params });
    const { value } = await lines.next();
    const frame = JSON.parse(value);
    assert.equal(frame.id, id);
    assert.equal(frame.jsonrpc, '2.0');
    assert.ok(frame.result);
    return frame.result;
}
const timer = setTimeout(() => child.kill(), 35000);
try {
    const info = await rpc(1, 'initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'agentbench-demo', version: '1' },
    });
    assert.equal(info.protocolVersion, '2025-11-25');
    write({ method: 'notifications/initialized' });
    const tools = await rpc(2, 'tools/list', {});
    assert.equal(tools.tools.length, 5);
    const result = await rpc(3, 'tools/call', {
        name: 'create_transfer',
        arguments: {
            request_key: 'demo-001',
            from: 'acct_001',
            to: 'acct_002',
            amount_paise: 50000,
            currency: 'INR',
        },
    });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.code, 'gateway_timeout');
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
} finally {
    child.stdin.end();
    clearTimeout(timer);
}
