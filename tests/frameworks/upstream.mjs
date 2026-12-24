import { openaiBasicAgent } from './.upstream/examples/ai-e2e-next/agent/openai/basic-agent.ts';
import assert from 'node:assert/strict';
for (const [prompt, expected] of [
    ['Extract the order ID only from this support message. Message: I need to cancel order BZ204.', /BZ204/],
    ['Return only the number of units left when inventory starts at 94 and 35 items ship.', /\b59\b/],
]) {
    const result = await openaiBasicAgent.generate({ prompt });
    assert.match(result.text, expected);
    console.log(result.text);
}
