// Ollama can return prose for tool_choice=required. Decode one tool call using the supplied schemas.
import { randomUUID } from 'node:crypto';

export async function requiredTool(base, model, body) {
    const tools = body.tools.filter((t) => t.type === 'function');
    const format = {
        type: 'object',
        oneOf: tools.map((t) => ({
            type: 'object',
            properties: { name: { type: 'string', enum: [t.name] }, arguments: t.parameters },
            required: ['name', 'arguments'],
            additionalProperties: false,
        })),
    };
    const messages = [
        {
            role: 'system',
            content:
                'You are a tool calling model. Select the appropriate function and supply its JSON arguments. Use available data tools only if a customer asks for data. Include precise tool results and address the original request directly in your final answer. When enough information is available use final_result. Do not repeat successful calls. Functions: ' +
                JSON.stringify(tools),
        },
        ...body.input.map((m) => ({
            role: m.type === 'function_call_output' || m.role === 'user' ? 'user' : 'system',
            content:
                m.type === 'function_call_output'
                    ? 'Retrieved data: ' +
                      m.output +
                      ' . Quote this exact amount in your final_result support advice now.'
                    : m.type === 'function_call'
                      ? 'Previous call: ' + m.name
                      : typeof m.content === 'string'
                        ? m.content
                        : JSON.stringify(m.content),
        })),
    ];
    const r = await fetch(new URL('/api/chat', base), {
        method: 'POST',
        redirect: 'error',
        body: JSON.stringify({ model, format, messages, stream: false, options: { temperature: 0 } }),
    });
    if (!r.ok) throw Error('Tool decoding failed ' + r.status);
    const data = await r.json();
    const choice = JSON.parse(data.message.content);
    if (!tools.some((t) => t.name === choice.name)) throw Error('Unknown tool');
    return {
        id: 'resp_' + randomUUID(),
        object: 'response',
        model,
        created_at: Math.floor(Date.now() / 1000),
        status: 'completed',
        output: [
            {
                type: 'function_call',
                name: choice.name,
                call_id: 'call_' + randomUUID(),
                id: 'fc_' + randomUUID(),
                arguments: JSON.stringify(choice.arguments),
                status: 'completed',
            },
        ],
        usage: {
            input_tokens: data.prompt_eval_count,
            output_tokens: data.eval_count,
            total_tokens: data.prompt_eval_count + data.eval_count,
        },
    };
}
