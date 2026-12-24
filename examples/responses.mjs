// One instance per test session. Resolve Responses continuations for stateless model servers.
export function responseSession() {
    const history = new Map();
    return {
        expand(body) {
            const { previous_response_id: id, ...request } = body;
            if (!id) return request;
            const prior = history.get(id);
            if (!prior || !Array.isArray(body.input)) throw Error('Unknown response continuation');
            return { ...request, input: [...prior, ...body.input] };
        },
        remember(input, response) {
            if (!response?.id || !Array.isArray(input) || !Array.isArray(response.output)) return;
            const rows = [...input, ...response.output.filter((x) => ['message', 'function_call'].includes(x.type))];
            if (rows.length > 128 || Buffer.byteLength(JSON.stringify(rows)) > 262144)
                throw Error('Response history too large');
            if (history.size >= 32) history.delete(history.keys().next().value);
            history.set(response.id, rows);
        },
        async stream(input, body, res) {
            let pending = '';
            for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
                pending += chunk;
                if (pending.length > 262144) throw Error('Response frame too large');
                const lines = pending.split(/\r?\n/);
                pending = lines.pop();
                for (const line of lines) {
                    if (!line.startsWith('data:')) continue;
                    const raw = line.slice(5).trim();
                    if (!raw || raw === '[DONE]') continue;
                    const event = JSON.parse(raw);
                    if (event.type === 'response.completed') this.remember(input, event.response);
                }
                if (res.destroyed) return;
                res.write(chunk);
            }
            res.end();
        },
    };
}
