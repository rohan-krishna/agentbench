import process from 'node:process';
import { test, expect, type Page } from '@playwright/test';
const email = process.env.AGENTBENCH_TEST_EMAIL;
const password = process.env.AGENTBENCH_TEST_PASSWORD;
const output = process.env.AGENTBENCH_SCREENSHOTS;
async function shot(page: Page, name: string) {
    if (!output) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: output + '/' + name + '.png', animations: 'disabled' });
}
test.beforeEach(async ({ page }) => {
    if (!email || !password) throw Error('Set the synthetic test operator email and password.');
    await page.goto('/worlds', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Operator sign in' })).toBeVisible();
    await shot(page, 'login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByLabel('Password').press('Enter');
    await expect(page.getByRole('heading', { name: 'Worlds', exact: true })).toBeVisible();
});
test('inspect the three showcase worlds and their snapshots', async ({ page }) => {
    test.skip(!process.env.AGENTBENCH_SHOWCASE, 'Run node examples/showcase.mjs before inspecting these fixtures.');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    for (const width of [320, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    for (const [world, snapshot] of [
        ['Workspace provisioning', 'Before provisioning'],
        ['Returns desk', 'Before refund'],
        ['Timeout after commit', 'before-payment'],
    ]) {
        await page
            .getByRole('link')
            .filter({ has: page.getByRole('heading', { name: world, exact: true }) })
            .first()
            .click();
        await expect(button('Restore ' + snapshot)).toBeVisible();
        await button('Connect agent').click();
        await expect(page.getByText('No credentials issued yet.')).toBeVisible();
        await page.keyboard.press('Escape');
        if (world === 'Workspace provisioning') {
            await expect(page.getByText('+45s · follow up')).toBeVisible();
            await expect(page.getByRole('row', { name: /team_01.*pending/ })).toBeVisible();
        } else {
            await page.locator('summary').filter({ hasText: '504' }).click();
            await expect(page.getByText('Agent received 504')).toBeVisible();
            if (world === 'Returns desk') {
                await expect(page.getByRole('table', { name: 'Changes to ord_01' })).toContainText('refunded');
                await expect(page.getByRole('table', { name: 'Changes to sku_01' })).toContainText('available');
                await shot(page, 'refund');
            } else {
                await expect(page.getByText('Ledger committed')).toBeVisible();
            }
        }
        await page.goto('/worlds');
    }
});

test('browse designs and check responsive layouts', async ({ page }) => {
    await shot(page, 'worlds');
    await page.getByRole('link', { name: 'Marketplace', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Marketplace' })).toBeVisible();
    for (const width of [1440, 1024, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await shot(page, 'market-' + width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.getByRole('button', { name: 'Scenarios', exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot(page, 'scenarios');
    await page.setViewportSize({ width: 320, height: 900 });
    await page.getByRole('button', { name: /Timeout after commit/ }).click();
    await page.getByRole('link', { name: 'New world with scenario' }).click();
    await expect(page.getByLabel('One-time fault')).toHaveValue('timeout_after_commit');
    await shot(page, 'create-mobile');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Setup', exact: true }).click();
    await shot(page, 'create');
});

test('timeout, single-display credential, replay, restore and stale tab', async ({ page, context }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto('/worlds/create?from=timeout', { waitUntil: 'domcontentloaded' });
    await expect(page.getByLabel('One-time fault')).toHaveValue('timeout_after_commit');
    await button('Validate & preview').click();
    await expect(page.getByText('Valid · initial state')).toBeVisible();
    await button('Create world').click();
    await button('Take snapshot').click();
    await page.getByLabel('Snapshot name').fill('before-payment');
    await button('Save snapshot').click();
    await expect(button('Restore before-payment')).toBeVisible();
    await button('Connect agent').click();
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download agent OpenAPI' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('bank.openapi.json');
    expect(await file.failure()).toBeNull();
    await button('Try request').click();
    await button('Issue agent token').click();
    await expect(button('Copy token')).toBeVisible();
    await button('Send request').click();
    await expect(page.getByText(/HTTP 504/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.locator('summary').filter({ hasText: '504' }).press('Enter');
    await expect(page.getByText('Agent received 504')).toBeVisible();
    await expect(page.getByText('Ledger committed')).toBeVisible();
    await expect(page.getByText('₹9,500')).toBeVisible();
    await shot(page, 'timeout');
    await button('Connect agent').click();
    await expect(button('Revoke')).toBeVisible();
    await expect(button('Copy token')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await button('Verify replay').click();
    await expect(page.getByText('Replay matched through step 1')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'timeout-mobile');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const stale = await context.newPage();
    await stale.goto(page.url(), { waitUntil: 'domcontentloaded' });
    await expect(stale.getByText('₹9,500')).toBeVisible();
    await page.bringToFront();
    await button('Restore before-payment').click();
    await button('Restore snapshot').click();
    await expect(page.getByLabel('Generation', { exact: true })).toHaveValue('2');
    await expect(page.getByText('No exchanges yet')).toBeVisible();
    await stale.bringToFront();
    await expect(stale.getByText(/Generation 1 is read-only/)).toBeVisible();
    await expect(stale.getByRole('button', { name: 'Connect agent' })).toHaveCount(0);
    await stale.close();
    await page.getByLabel('Generation', { exact: true }).selectOption('1');
    await expect(page.getByText('₹9,500')).toBeVisible();
    await expect(button('Connect agent')).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByLabel('Password')).toBeVisible();
});
test('create product world, publish a private copy and unpublish', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const title = 'Stock test ' + Date.now();
    await page.getByRole('link', { name: 'New world' }).click();
    await button('Last item in stock').click();
    await page.getByLabel('World name').fill(title);
    await button('Configure scenario').click();
    await button('Add event').click();
    await button('Remove event 2').click();
    await button('Create world').click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await button('30s').click();
    await expect(page.getByText('No exchanges yet')).toHaveCount(0);
    await expect(page.getByRole('row', { name: 'sku_01 0 Canvas tote 1' })).toBeVisible();
    await shot(page, 'product');
    await button('Save world to library').click();
    await page.getByLabel('Description').fill('Simulate a stock reservation race.');
    await button('Save privately').click();
    await button('Publish to marketplace').click();
    await button('Publish').click();
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
    await page.getByRole('link', { name: 'Marketplace', exact: true }).click();
    await page.getByRole('searchbox').fill(title);
    await page.getByRole('button', { name: new RegExp(title) }).click();
    await button('Unpublish').click();
    await button('Unpublish').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: new RegExp(title) })).toContainText('Private');
});

test('build a product from fields and actions and run a delayed job', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog');
    const label = (name: string) => dialog.getByLabel(name, { exact: true });
    const select = (name: string) => dialog.getByRole('combobox', { name, exact: true });
    await page.goto('/worlds/create');
    await button('Custom product').click();
    await button('Edit product').click();
    await button('New collection').click();
    await label('Collection').fill('shipments');
    await label('Record ID').fill('box_1');
    await label('Value').fill('ready');
    await button('Save record').click();
    await expect(dialog).toHaveCount(0);
    await button('New action').click();
    await label('Action name').fill('deliver');
    await select('Collection').selectOption('shipments');
    await label('Description').fill('Complete delivery when a box is ready.');
    await select('Available to').selectOption('actor');
    await select('Required field').selectOption('status');
    await label('Must equal').fill('ready');
    await label('New value').fill('delivered');
    await shot(page, 'action-editor');
    await button('Save action').click();
    await expect(dialog).toHaveCount(0);
    await button('New action').click();
    await label('Action name').fill('dispatch');
    await select('Collection').selectOption('shipments');
    await label('Description').fill('Create a new shipment.');
    await select('Behavior').selectOption('create');
    await select('Follow-up action').selectOption('deliver');
    await label('Delay (ms)').fill('30000');
    await button('Save action').click();
    await expect(dialog).toHaveCount(0);
    await button('Remove collection requests').click();
    await button('Remove from draft').click();
    await expect(dialog).toHaveCount(0);
    await shot(page, 'product-editor');
    await button('Create world').click();
    await button('Connect agent').click();
    await button('Try request').click();
    await button('Issue agent token').click();
    await expect(select('Action')).toHaveValue('dispatch');
    await label('Record ID').fill('box_2');
    await label('status').fill('ready');
    await button('Send request').click();
    await expect(dialog.getByText(/HTTP 200/)).toBeVisible();
    await button('Lookup').click();
    await button('Send request').click();
    await expect(dialog.getByText(/"invocation"/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('row', { name: 'box_2 ready' })).toBeVisible();
    await button('30s').click();
    await expect(page.getByRole('row', { name: 'box_2 delivered' })).toBeVisible();
    await page.locator('summary').filter({ hasText: 'Advance' }).first().click();
    await expect(page.getByRole('table', { name: 'Changes to box_2' })).toContainText('ready');
    await expect(page.getByRole('table', { name: 'Changes to box_2' })).toContainText('delivered');
    await shot(page, 'shipment-event');
    await button('State after step 3').click();
    await expect(dialog.getByRole('row', { name: 'box_2 delivered' })).toBeVisible();
    await page.keyboard.press('Escape');
    await button('Verify replay').click();
    await expect(page.getByText('Replay matched through step 3')).toBeVisible();
});

test('save a scenario, install it on another world and handle session expiry', async ({ page, context }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const name = 'Scenario target ' + Date.now();
    await page.goto('/worlds/create');
    await page.getByLabel('World name').fill(name);
    await button('Create world').click();
    await expect(button('Install')).toBeVisible();
    const id = page.url().split('/').pop()!;
    await page.goto('/worlds/create?scenario=1');
    await button('Add event').click();
    await page.getByLabel('After (ms)').fill('0');
    await button('Validate & preview').click();
    await expect(page.getByText(/after_ms/)).toBeVisible();
    await page.getByLabel('After (ms)').fill('30000');
    await button('Save scenario').click();
    await page.getByLabel('Title', { exact: true }).fill('Brief freeze ' + Date.now());
    await page.getByLabel('Description').fill('Freeze Asha after 30 seconds.');
    await button('Save privately').click();
    await button('Install in world').click();
    await page.getByRole('combobox', { name: 'Target world' }).selectOption(id);
    await button('Install scenario').click();
    await expect(page.getByText('+30s · freeze')).toBeVisible();
    await button('30s').click();
    await expect(page.getByRole('row', { name: /Asha.*frozen/i })).toBeVisible();
    await button('Install').click();
    await expect(button('Remove event 1')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await context.clearCookies();
    await expect(page.getByText(/session expired/i)).toBeVisible();
});
test('import a specification, validate the scenario and connect through MCP', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.getByRole('link', { name: 'New world' }).click();
    await button('Import OpenAPI').click();
    await page.getByLabel('JSON or YAML file').setInputFiles('examples/products/orders.openapi.yaml');
    await button('Generate world').click();
    await expect(page.getByText('POST /orders/{id}/cancel → run_cancelOrder')).toBeVisible();
    await page.getByLabel('Starting scenario').selectOption('Competing user');
    await button('Use generated world').click();
    await expect(page.getByText('Business actions')).toBeVisible();
    await page.getByText('Compare a sanitized trace').click();
    await page
        .getByLabel('Trace steps')
        .fill(
            JSON.stringify([
                { request: { service: 'main', method: 'POST', path: '/orders/orders_02/cancel' }, status: 409 },
            ]),
        );
    await button('Compare trace').click();
    await button('Apply guard and recheck').click();
    await expect(page.getByText('Matched through step 1')).toBeVisible();
    await page.getByText('Package version and outcome checks').click();
    await page.getByLabel('Target record').selectOption('0');
    await page.getByLabel('Target field').selectOption('status');
    await page.getByLabel('Expected value').fill('cancelled');
    await button('Add check').click();
    await button('Create world').click();
    await button('Connect agent').click();
    await button('Issue agent token').click();
    const token = await page.locator('.secret code').innerText();
    const headers = { Authorization: 'Bearer ' + token };
    const list = await page.request.get('/api/v1/twin/main/orders?limit=1&status=pending', { headers });
    expect(await list.json()).toEqual([
        { id: 'orders_01', currency: 'USD', total_cents: 1299, customer_email: 'maya@example.test', status: 'pending' },
    ]);
    const rejected = await page.request.post('/api/v1/twin/main/orders/orders_02/cancel', { headers });
    expect(rejected.status()).toBe(409);
    await page.getByText('MCP', { exact: true }).click();
    await expect(page.getByText(/AGENTBENCH_PRODUCT_URL/)).toBeVisible();
    await page.keyboard.press('Escape');
    await button('30s').click();
    await expect(page.getByRole('row').filter({ hasText: 'orders_01' }).first()).toContainText('cancelled');
    await expect(page.getByText('Outcome checks · 1 of 1 passed')).toBeVisible();
});
test('read-only imports expose schema without a submit action', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto('/worlds/create');
    await button('Import OpenAPI').click();
    const content = { 'application/json': { schema: { properties: { title: { type: 'string' } } } } };
    await page
        .getByLabel('Or paste a specification')
        .fill(
            JSON.stringify({ openapi: '3.0.3', paths: { '/articles': { get: { responses: { 200: { content } } } } } }),
        );
    await button('Generate world').click();
    await button('Use generated world').click();
    await expect(page.getByText('Business actions')).toBeVisible();
    await button('Create world').click();
    await button('Connect agent').click();
    await button('Try request').click();
    await expect(button('Submit')).toHaveCount(0);
    await button('Issue agent token').click();
    await button('Send request').click();
    await expect(page.getByRole('dialog').getByText(/HTTP 200/)).toBeVisible();
});
test('a bundled trace runs off-line and an HTTP client observes the same refund', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto('/worlds/create?from=refund-services');
    await button('Edit product').click();
    await page.getByText('Compare a sanitized trace').click();
    await page.getByLabel('Trace JSON').setInputFiles('examples/products/refund.trace.json');
    await button('Compare trace').click();
    await expect(page.getByText('Matched through step 5')).toBeVisible();
    await page
        .getByLabel('Trace steps')
        .fill('[{"request":{"method":"GET","path":"/v2/orders/ord_01","service":"store"},"status":404}]');
    await button('Compare trace').click();
    await expect(page.getByText('Mismatch at step 1')).toBeVisible();
    await button('Create world').click();
    await button('Connect agent').click();
    await expect(page.getByText(/twin\/warehouse/)).toBeVisible();
});
test('original nested create and update contract works with bearer credentials', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const contact = {
        type: 'object',
        properties: { name: { type: 'string' }, rank: { type: 'integer', minimum: 1, maximum: 4 } },
    };
    const payload = {
        type: 'object',
        required: ['contact'],
        properties: { contact: { ...contact, required: ['name'] } },
    };
    const requestBody = { content: { 'application/json': { schema: payload } } };
    const response = {
        content: {
            'application/json': {
                schema: {
                    type: 'object',
                    properties: { data: { type: 'object', properties: { id: { type: 'string' }, contact } } },
                },
            },
        },
    };
    const paths = {
        '/clients': { post: { requestBody, responses: { 201: response } } },
        '/clients/{id}': {
            patch: {
                requestBody: { content: { 'application/json': { schema: { properties: { contact } } } } },
                responses: { 200: response },
            },
            get: { responses: { 200: response } },
        },
    };
    await page.goto('/worlds/create');
    await button('Import OpenAPI').click();
    await page.getByLabel('Or paste a specification').fill(JSON.stringify({ openapi: '3.1.0', paths }));
    await button('Generate world').click();
    await button('Use generated world').click();
    await expect(page.getByText('Business actions')).toBeVisible();
    await button('Create world').click();
    await button('Connect agent').click();
    await button('Issue agent token').click();
    const headers = { Authorization: 'Bearer ' + (await page.locator('.secret code').innerText()) };
    const url = '/api/v1/twin/main/clients';
    const invalid = await page.request.post(url, { headers, data: { contact: { name: 'Ana', rank: 9 } } });
    expect(invalid.status()).toBe(422);
    const created = await page.request.post(url, { headers, data: { contact: { name: 'Ana', rank: 2 } } });
    expect(created.status()).toBe(201);
    const {
        data: { id },
    } = await created.json();
    expect(id).toBeTruthy();
    const changed = await page.request.patch(url + '/' + id, { headers, data: { contact: { rank: 3 } } });
    expect(await changed.json()).toEqual({ data: { id, contact: { name: 'Ana', rank: 3 } } });
    const read = await page.request.get(url + '/' + id, { headers });
    expect(await read.json()).toEqual(await changed.json());
});
test('nested resource parents, structured values and cursor metadata survive replay', async ({ page }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const schema = {
        type: 'object',
        properties: {
            id: { type: 'integer', readOnly: true },
            amount: { type: 'number' },
            memo: { type: ['string', 'null'] },
            items: { type: 'array', items: { type: 'object' } },
        },
    };
    const json = (s: unknown) => ({ content: { 'application/json': { schema: s } } });
    const path = '/teams/{team}/invoices';
    const list = {
        type: 'object',
        properties: {
            data: { type: 'array', items: schema },
            total: { type: 'integer' },
            next_cursor: { type: 'string' },
        },
    };
    const paths = {
        [path]: {
            get: { responses: { 200: json(list) } },
            post: { requestBody: json(schema), responses: { 201: json(schema) } },
        },
        [path + '/{invoice}']: { get: { responses: { 200: json(schema) } } },
    };
    await page.goto('/worlds/create');
    await button('Import OpenAPI').click();
    await page.getByLabel('Or paste a specification').fill(JSON.stringify({ openapi: '3.1.0', paths }));
    await button('Generate world').click();
    await button('Use generated world').click();
    await expect(page.getByText('Business actions')).toBeVisible();
    await button('Create world').click();
    await button('Connect agent').click();
    await button('Issue agent token').click();
    const headers = { Authorization: 'Bearer ' + (await page.locator('.secret code').innerText()) };
    const url = '/api/v1/twin/main/teams/acme/invoices';
    const data = { amount: 9.25, memo: null, items: [{ sku: 'sku_01', quantity: 2 }] };
    for (const amount of [9.25, 12.5]) {
        const created = await page.request.post(url, { headers, data: { ...data, amount } });
        expect(created.status()).toBe(201);
        expect(await created.json()).toEqual({ ...data, amount, id: expect.any(Number) });
    }
    const first = await (await page.request.get(url + '?limit=1', { headers })).json();
    expect(first.total).toBe(2);
    expect(first.data.length).toBe(1);
    expect(first.next_cursor).toBe(String(first.data[0].id));
    const second = await (await page.request.get(url + '?cursor=' + first.next_cursor, { headers })).json();
    expect(second.data[0].id).not.toBe(first.data[0].id);
    expect(second.next_cursor).toBeNull();
    expect((await page.request.get(url.replace('acme', 'other') + '/' + first.next_cursor, { headers })).status()).toBe(
        404,
    );
    await page.keyboard.press('Escape');
    await button('Verify replay').click();
    await expect(page.getByText('Replay matched through step 5')).toBeVisible();
});
