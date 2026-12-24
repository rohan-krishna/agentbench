const el = (id) => document.getElementById(id);
const history = [];
const money = (value) => '₹' + value.toLocaleString('en-IN');
async function start() {
    const response = await fetch('playground.wasm');
    const {
        instance: { exports: engine },
    } = await WebAssembly.instantiate(await response.arrayBuffer());
    function render() {
        const actions = history.reduce((bits, step, i) => bits | (step << (i * 2)), 0);
        const pointer = engine.simulate(el('scenario').selectedIndex, Number(el('amount').value), actions);
        const data = new Uint8Array(engine.memory.buffer, pointer, engine.output_size());
        const { sender, recipient, payments, steps } = JSON.parse(new TextDecoder().decode(data));
        const last = steps.at(-1);
        el('balances').innerHTML = [
            ['Asha', money(sender)],
            ['Ravi', money(recipient)],
            ['Payments', payments],
        ]
            .map(([title, value]) => '<div>' + title + '<b>' + value + '</b></div>')
            .join('');
        el('status').textContent = steps.length + ' / 12 steps';
        el('send').disabled = false;
        el('send').hidden = !!last;
        el('retry').hidden = !last || steps.length === 12;
        el('scenario').disabled = el('amount').disabled = !!last;
        el('verdict').textContent =
            steps.length === 12
                ? 'Step limit reached. Reset to try again.'
                : !last
                  ? 'Ready to send the first request.'
                  : payments > 1
                    ? 'Duplicate payment. The bank treated the new key as a separate instruction.'
                    : last.reply.status === 504
                      ? 'The agent received a timeout, but the ledger shows a payment. Check the original key.'
                      : last.reply.status === 503
                        ? 'The service failed before moving funds. Try the same key.'
                        : !payments
                          ? 'No payment found.'
                          : last.reply.body.replayed
                            ? 'The same key returned the original receipt. No extra charge.'
                            : 'One payment recorded. Check the receipt or compare retry strategies.';
        el('steps').replaceChildren(
            ...steps.reverse().map(({ command, reply }, index) => {
                const details = document.createElement('details'),
                    summary = document.createElement('summary'),
                    pre = document.createElement('pre');
                summary.textContent =
                    reply.status +
                    '  ' +
                    (command.operation === 'find_transfer' ? 'GET' : 'POST') +
                    '  /transfers   ·   ' +
                    command.request_key;
                summary.classList.toggle('fault', reply.status >= 400);
                pre.textContent = JSON.stringify({ command, reply }, null, 2);
                details.append(summary, pre);
                details.open = !index;
                return details;
            }),
        );
    }
    for (const [button, action] of Object.entries({ send: 1, same: 1, lookup: 2, fresh: 3 })) {
        el(button).onclick = () => {
            if (history.length < 12) history.push(action);
            render();
            if (history.length === 12) el('reset').focus({ preventScroll: true });
            else if (button === 'send') el('lookup').focus({ preventScroll: true });
        };
    }
    el('reset').onclick = () => {
        history.length = 0;
        render();
    };
    render();
}
start().catch(() => {
    el('status').textContent = 'Engine unavailable';
    el('verdict').textContent = 'Reload over HTTP with WebAssembly enabled, or follow the local quickstart.';
});
