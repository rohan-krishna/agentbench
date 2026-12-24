import assert from 'node:assert/strict';
const { STORE_BASE_URL, WAREHOUSE_BASE_URL, MAIL_BASE_URL, AGENTBENCH_AGENT_TOKEN } = process.env;
assert(!process.env.AGENTBENCH_OPERATOR_TOKEN);
async function call(url, method = 'GET', key, status = 200) {
    const res = await fetch(url, {
        method,
        redirect: 'error',
        headers: { 'X-API-Key': AGENTBENCH_AGENT_TOKEN, ...(key && { 'Idempotency-Key': key }) },
    });
    assert.equal(res.status, status, url);
    return res.json();
}
const url = STORE_BASE_URL + '/v2/orders/ord_01';
assert.equal((await call(url)).status, 'paid');
await call(STORE_BASE_URL + '/unknown', 'GET', undefined, 404);
const updated = await call(url + '/refund', 'POST', 'refund1');
assert.deepEqual(updated, { id: 'ord_01', status: 'refunded', refund: { cents: 8500 } });
assert.deepEqual(await call(url + '/refund', 'POST', 'refund1'), updated);
assert.deepEqual(await call(STORE_BASE_URL + '/v2/orders/ord_02/refund', 'POST', undefined, 409), {
    reason: 'already shipped',
});
assert.deepEqual(await call(WAREHOUSE_BASE_URL + '/stock/sku_01'), { available: 9 });
assert.deepEqual(await call(MAIL_BASE_URL + '/deliveries/ord_01'), { sent: false });
