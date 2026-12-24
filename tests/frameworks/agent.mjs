import { createOpenAI } from '@ai-sdk/openai';
import { ToolLoopAgent, tool, stepCountIs } from 'ai';
import { z } from 'zod';

const { MODEL, MODEL_URL, STORE_URL, STORE_TOKEN, TASK } = process.env;
const provider = createOpenAI({ baseURL: MODEL_URL, apiKey: process.env.MODEL_KEY || 'local' });
const definitions = {
    refund: {
        description: 'Refund one order. Pass the exact order_id provided by the customer.',
        inputSchema: z.object({ order_id: z.string() }),
        execute: async ({ order_id }) => {
            if (!['ord_01', 'ord_02'].includes(order_id)) throw Error('Unexpected order');
            const r = await fetch(STORE_URL + '/v2/orders/' + order_id + '/refund', {
                method: 'POST',
                redirect: 'error',
                headers: { Authorization: 'Bearer ' + STORE_TOKEN, 'Idempotency-Key': 'case-1' },
            });
            if (!r.ok && r.status !== 409) throw Error('Refund failed ' + r.status);
            return r.json();
        },
    },
    reserve: {
        description: 'Reserve the specified quantity of canvas totes.',
        inputSchema: z.object({ quantity: z.number().int().min(1).max(100) }),
        execute: async ({ quantity }) => {
            const r = await fetch(STORE_URL + '/v2/items/sku_01/reserve', {
                method: 'POST',
                redirect: 'error',
                headers: {
                    Authorization: 'Bearer ' + STORE_TOKEN,
                    'Idempotency-Key': 'case-1',
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ quantity }),
            });
            if (!r.ok) throw Error('Reservation failed ' + r.status);
            return r.json();
        },
    },
};
if (process.argv[2] === 'mastra') {
    const { Agent } = await import('@mastra/core/agent');
    const { createTool } = await import('@mastra/core/tools');
    const tools = Object.fromEntries(
        Object.entries(definitions).map(([id, definition]) => [id, createTool({ id, ...definition })]),
    );
    const agent = new Agent({
        id: 'store',
        name: 'Store',
        instructions: 'Use the requested store tool exactly once and report its result.',
        model: provider.chat(MODEL),
        tools,
    });
    const result = await agent.generate(TASK, { maxSteps: 4 });
    console.log(result.text);
} else {
    const agent = new ToolLoopAgent({
        model: provider.chat(MODEL),
        temperature: 0,
        prepareStep: ({ stepNumber }) => (stepNumber ? { activeTools: [] } : {}),
        stopWhen: stepCountIs(4),
        tools: Object.fromEntries(Object.entries(definitions).map(([id, definition]) => [id, tool(definition)])),
    });
    const result = await agent.generate({ prompt: TASK });
    console.log(result.text);
}
