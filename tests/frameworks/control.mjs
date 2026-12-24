import assert from 'node:assert/strict';
const base = process.env.AGENTBENCH_URL;
const operator = process.env.AGENTBENCH_OPERATOR_TOKEN;
export async function control(path, body, method = body ? 'POST' : 'GET') {
    assert(operator && /^http:\/\/127\.0\.0\.1:(18080|8000)$/.test(base));
    const response = await fetch(base + '/api/v1' + path, {
        method,
        headers: {
            Authorization: 'Bearer ' + operator,
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: body && JSON.stringify(body),
        redirect: 'error',
    });
    if (!response.ok) throw Error(path + ' ' + response.status + ' ' + (await response.text()).slice(0, 200));
    if (response.status !== 204) return response.json();
}
