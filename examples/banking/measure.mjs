// Run against a disposable release server. The worlds and their histories are retained.
import assert from 'node:assert/strict';
const base = process.env.AGENTBENCH_URL;
const operator = process.env.AGENTBENCH_OPERATOR_TOKEN;
assert(['http://127.0.0.1:18080', 'http://127.0.0.1:8000'].includes(base) && operator);
async function post(path, data, token = operator, key) {
    const r = await fetch(base + '/api/v1' + path, {
        method: 'POST',
        redirect: 'error',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token,
            ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: JSON.stringify(data),
    });
    assert(r.ok, 'Unexpected HTTP ' + r.status);
    return r.json();
}
async function measure(name, workers, requests, task) {
    const samples = [];
    const start = performance.now();
    await Promise.all(
        Array.from({ length: workers }, async (_, n) => {
            for (let i = 0; i < requests; i++) {
                const then = performance.now();
                await task(n, i);
                samples.push(performance.now() - then);
            }
        }),
    );
    const throughput = (1000 * samples.length) / (performance.now() - start);
    samples.sort((a, b) => a - b);
    const percentile = (f) => samples[Math.ceil(f * samples.length) - 1].toFixed(2);
    console.log(
        name,
        samples.length,
        'p50',
        percentile(0.5),
        'p95',
        percentile(0.95),
        'ms',
        throughput.toFixed(1) + '/s',
    );
}
for (const count of [2, 100]) {
    for (const [worlds, workers] of [
        [1, 1],
        [1, 10],
        [10, 10],
    ]) {
        console.log(count, 'accounts', worlds, 'worlds', workers, 'clients');
        const ids = [],
            tokens = [];
        for (let i = 0; i < worlds; i++) {
            const { id } = await post('/worlds', { name: 'Benchmark', template: 'banking.v1', account_count: count });
            ids.push(id);
            tokens.push((await post('/worlds/' + id + '/credentials', { generation: 1 })).token);
        }
        await measure('HTTP transfer', workers, (100 * worlds) / workers, async (n, i) => {
            const response = await post(
                '/bank/transfers',
                { from: 'acct_001', to: 'acct_002', amount_paise: 100, currency: 'INR' },
                tokens[n % worlds],
                'sample-' + String((n * 100 * worlds) / workers + i).padStart(3, '0'),
            );
            assert.equal(response.replayed, false);
        });
        await measure('HTTP replay', worlds, 20 / worlds, async (n) => {
            const report = await post('/worlds/' + ids[n] + '/generations/1/verifications', {});
            assert(report.matched && report.through_step === 100);
        });
    }
}
