import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { importOpenApi } from '../../resources/js/components/openapi';

test('local refs generate deterministic records, transitions and scenario inputs', () => {
    const source = readFileSync('examples/products/orders.openapi.yaml', 'utf8');
    const draft = importOpenApi(source);
    expect(draft).toEqual(importOpenApi(source));
    expect(draft.config.product?.collections.orders.orders_01).toMatchObject({
        status: 'pending',
        customer_email: 'maya@example.test',
        total_cents: 1299,
    });
    expect(draft.config.product?.actions.cancelOrder.changes).toContainEqual({
        field: 'status',
        op: 'set',
        value: 'cancelled',
    });
    expect(draft.scenarios['Competing user'].events[0]).toMatchObject({
        invocation: { action: 'cancelOrder', record_id: 'orders_01' },
    });
});
test('read-only JSON omits secrets and external references without inventing writes', () => {
    const content = {
        'application/json': {
            schema: {
                properties: {
                    email: { type: 'string', example: 'private' },
                    access_token: { type: 'string' },
                    nested: { $ref: 'https://private' },
                },
            },
        },
    };
    const draft = importOpenApi(
        JSON.stringify({
            openapi: '3.0.3',
            servers: [{ url: 'https://private' }],
            paths: { '/contacts': { get: { responses: { 200: { content } } } } },
        }),
    );
    expect(draft.config.product?.actions).toEqual({});
    expect(JSON.stringify(draft)).not.toMatch(/private|access_token/);
    expect(Object.keys(draft.scenarios)).toEqual(['Normal']);
    expect(() => importOpenApi('openapi: 2.0')).toThrow();
    expect(() => importOpenApi('openapi: 3.0.1\na: &a [1]\nb: *a')).toThrow();
});
