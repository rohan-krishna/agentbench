import { useState, useEffect } from 'react';
import { Cable, KeyRound, Send, Trash2, Download } from 'lucide-react';
import { Alert, Code, CopyButton, Dialog, Tabs } from './Console';
import { api, useTask, pretty } from './api';
import type { Credential, State } from '../types/worlds';
import { ActionForm, defaultCall } from './ScenarioEditor';

type Options = { path: string; state: State; close: () => void; refresh: () => void };
export function Connection({ path, state, close, refresh }: Options) {
    const [keys, setKeys] = useState<Credential[]>([]);
    const [issued, setIssued] = useState<Credential & { token: string }>();
    const [loaded, setLoaded] = useState(false);
    const twin = state.product?.data.twin;
    const recorded = new Map(
        twin?.fixtures?.map(({ method, path, service }) => [
            service + ' ' + method + ' ' + path,
            { method, path, service, status: 'Recorded' },
        ]),
    );
    const routes = [...(twin?.routes ?? []), ...recorded.values()];
    const [mode, setMode] = useState('oauth');
    const [tab, setTab] = useState(routes?.length ? 'Original API' : 'REST');
    const { busy, error, run, setError } = useTask();
    const product = state.product?.data;
    const target = product ? '/api/v1/product' : '/api/v1/bank';
    const base = location.origin + target;
    const url = path + '/credentials';
    const generation = state.generation;
    useEffect(() => {
        let active = true;
        void api<{ generation: number; credentials: Credential[] }>(url)
            .then((data) => {
                if (!active) return;
                if (generation !== data.generation) {
                    setError('The active generation changed. Refresh this world.');
                    return;
                }
                setKeys(data.credentials);
                setLoaded(true);
            })
            .catch(() => {
                if (active) setError('Could not load credentials. Refresh or sign in again.');
            });
        return () => {
            active = false;
        };
    }, [url, generation, setError]);
    const [key, setKey] = useState('demo-001');
    const [amount, setAmount] = useState(50000);
    const [from, setFrom] = useState('acct_001');
    const [to, setTo] = useState('acct_002');
    const [call, setCall] = useState(() =>
        product && Object.keys(product.actions).length
            ? defaultCall(
                  product,
                  Object.keys(product.actions).find((name) => !product.actions[name].actor_only),
              )
            : null,
    );
    const [result, setResult] = useState('');
    const [method, setMethod] = useState(product && !call ? 'Schema' : 'Submit');
    const write = method === 'Submit';
    const endpoint = write
        ? call
            ? '/actions/' + call.action
            : '/transfers'
        : method === 'Lookup'
          ? (product ? '/receipts' : '/transfers') + '?request_key=' + encodeURIComponent(key)
          : product
            ? ''
            : '/accounts';
    const payload = call
        ? { record_id: call.record_id, inputs: call.inputs }
        : { from, to, amount_paise: amount, currency: 'INR' };
    async function send() {
        if (!issued) return;
        setResult('');
        const resp = await fetch(target + endpoint, {
            method: write ? 'POST' : 'GET',
            headers: {
                Accept: 'application/json',
                Authorization: 'Bearer ' + issued.token,
                ...(write ? { 'Idempotency-Key': key, 'Content-Type': 'application/json' } : {}),
            },
            body: write ? JSON.stringify(payload) : undefined,
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-store',
        });
        setResult('HTTP ' + resp.status + '\n' + pretty(await resp.json()));
        refresh();
    }
    const transport = product ? 'Connect product' : 'Connect agent';
    return (
        <Dialog close={close} title={transport} wide>
            <p>
                Generation {generation} · Agent credentials expire in 24 hours. Only connect agents that use synthetic
                data and have no live tools.
            </p>
            {tab === 'Original API' ? (
                <div className="stack">
                    <p>
                        Change each client’s base URL and use the agent token as a bearer token or X-API-Key. Keep
                        original paths and JSON bodies. Only listed routes are simulated.
                    </p>
                    {[...new Set(routes?.map((r) => r.service))].map((service) => {
                        const url = location.origin + '/api/v1/twin/' + service;
                        const profile = {
                            base: location.origin,
                            service,
                            clients: {
                                sandbox: {
                                    mode,
                                    tokenEnv: 'AGENTBENCH_AGENT_TOKEN',
                                    secretEnv: 'SANDBOX_SECRET',
                                    allow: routes
                                        ?.filter((r) => r.service === service)
                                        .map((r) => r.method + ' ' + r.path.replace(/\{([^}]+)\}/g, ':$1')),
                                },
                            },
                        };
                        return (
                            <div key={service} className="inset stack">
                                <strong>{service}</strong>
                                <div className="copy-line">
                                    <code>{url}</code>
                                    <CopyButton text="Copy URL" value={url} />
                                </div>
                                <details>
                                    <summary>Mapped routes</summary>
                                    {routes
                                        ?.filter((r) => r.service === service)
                                        .map((r) => (
                                            <p key={r.method + r.path}>
                                                <code>
                                                    {r.method} {r.path}
                                                </code>{' '}
                                                · {r.status}
                                            </p>
                                        ))}
                                </details>
                                <details>
                                    <summary>Local gateway configuration</summary>
                                    <div className="stack">
                                        <p>
                                            Use a dedicated local origin if your SDK drops path prefixes. Keep the agent
                                            token in the gateway environment. Give the client a separate synthetic
                                            secret of at least 16 characters.
                                        </p>
                                        <label>
                                            Client authentication
                                            <select value={mode} onChange={(e) => setMode(e.target.value)}>
                                                <option value="oauth">OAuth client credentials</option>
                                                <option value="signed">HMAC-SHA256 signature</option>
                                                <option value="bearer">Bearer</option>
                                            </select>
                                        </label>
                                        {mode === 'oauth' && (
                                            <p>
                                                Use client ID sandbox with POST /oauth/token and
                                                grant_type=client_credentials.
                                            </p>
                                        )}
                                        {mode === 'signed' && (
                                            <p>
                                                Use X-Client-Id, X-Timestamp and X-Signature as described in
                                                DIGITAL-TWINS.md.
                                            </p>
                                        )}
                                        <Code data={profile} />
                                        <CopyButton value={JSON.stringify(profile, null, 2)} text="Copy gateway JSON" />
                                        <p>
                                            Save as gateway.json, set the two environment variables, then run from the
                                            project root.
                                        </p>
                                        <Code data="node examples/gateway.mjs gateway.json" />
                                    </div>
                                </details>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="copy-line">
                    <code>{base}</code>
                    <CopyButton value={base} text="Copy URL" />
                </div>
            )}
            <Tabs
                items={[...(routes?.length ? ['Original API'] : []), 'REST', 'MCP', 'Try request']}
                selected={tab}
                change={setTab}
            />
            {tab === 'REST' && (
                <div className="stack tight">
                    <p>Send your scoped token as a bearer credential. Supply an Idempotency-Key for writes.</p>
                    <Code
                        data={
                            product
                                ? 'GET  /api/v1/product\nGET  /api/v1/product/records/{collection}\nGET  /api/v1/product/records/{collection}/{id}\nPOST /api/v1/product/actions/{action}\nGET  /api/v1/product/receipts?request_key=…'
                                : 'GET  /accounts\nPOST /transfers\nGET  /transfers/{id}\nGET  /transfers?request_key=…'
                        }
                    />
                    <div className="row">
                        <a
                            className="btn small"
                            href={'/console' + path + '/openapi'}
                            download={product ? 'product.openapi.json' : 'bank.openapi.json'}
                        >
                            <Download /> Download agent OpenAPI
                        </a>
                        <a className="text-action" href="/openapi.json" target="_blank" rel="noreferrer">
                            Full API reference
                        </a>
                    </div>
                    <p>The download contains the public endpoints and field types. Supply the token separately.</p>
                </div>
            )}
            {tab === 'MCP' && (
                <div className="stack tight">
                    <p>
                        Build the stdio bridge and pass the token through your client’s environment. Restart it after a
                        reset or restore.
                    </p>
                    <Code
                        data={
                            'cargo build -p agentbench-mcp --release --locked\n' +
                            (product ? 'AGENTBENCH_PRODUCT_URL=' : 'AGENTBENCH_BANK_URL=') +
                            base +
                            ' \\\nAGENTBENCH_AGENT_TOKEN="$AGENTBENCH_AGENT_TOKEN" \\\n./target/release/agentbench-mcp'
                        }
                    />
                </div>
            )}
            {issued ? (
                <div className="inset stack tight">
                    <h3>Copy this token now</h3>
                    <p>Closing the panel hides the token permanently. Store it in your agent’s environment.</p>
                    <div className="copy-line secret">
                        <code>{issued.token}</code>
                        <CopyButton text="Copy token" value={issued.token} />
                    </div>
                </div>
            ) : (
                <button
                    className="btn primary"
                    disabled={busy || !loaded}
                    onClick={() =>
                        void run(async () => {
                            const next = await api<Credential & { token: string }>(url, { generation });
                            setIssued(next);
                            setKeys((old) => [{ key_id: next.key_id, expires_at: next.expires_at }, ...old]);
                        })
                    }
                >
                    <KeyRound />
                    Issue agent token
                </button>
            )}
            {tab === 'Try request' && (
                <div className="stack">
                    {!issued ? (
                        <p>Issue a token above to make real requests to this simulated world from this panel.</p>
                    ) : (
                        <>
                            <Tabs
                                items={
                                    product && !call
                                        ? ['Schema']
                                        : ['Submit', 'Lookup', product ? 'Schema' : 'Accounts']
                                }
                                selected={method}
                                change={(m) => {
                                    setResult('');
                                    setMethod(m);
                                }}
                            />
                            <div className="fields">
                                {(write || method === 'Lookup') && (
                                    <label>
                                        Request key
                                        <input maxLength={96} value={key} onChange={(e) => setKey(e.target.value)} />
                                    </label>
                                )}
                                {write &&
                                    (product && call ? (
                                        <ActionForm product={product} value={call} change={setCall} agent />
                                    ) : (
                                        <>
                                            <label>
                                                From
                                                <select value={from} onChange={(e) => setFrom(e.target.value)}>
                                                    {Object.keys(state.accounts).map((id) => (
                                                        <option key={id}>{id}</option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label>
                                                To
                                                <select value={to} onChange={(e) => setTo(e.target.value)}>
                                                    {Object.keys(state.accounts).map((id) => (
                                                        <option key={id}>{id}</option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label>
                                                Amount in paise
                                                <input
                                                    type="number"
                                                    value={amount}
                                                    onChange={(e) => setAmount(Number(e.target.value))}
                                                />
                                            </label>
                                        </>
                                    ))}
                            </div>
                            <Code
                                data={
                                    (write ? 'POST ' : 'GET ') +
                                    target +
                                    endpoint +
                                    (write ? '\n' + pretty(payload) : '')
                                }
                            />
                            <button className="btn primary" disabled={busy} onClick={() => void run(send)}>
                                <Send />
                                Send request
                            </button>
                            {result && (
                                <div aria-live="polite">
                                    <Code data={result} />
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}
            <Alert error={error} />
            <div className="stack tight divider">
                <h3>Active credentials</h3>
                {!loaded ? (
                    <p>Loading…</p>
                ) : !keys.length ? (
                    <p>No credentials issued yet.</p>
                ) : (
                    keys.map((k) => (
                        <div className="split" key={k.key_id}>
                            <span className="row">
                                <Cable />
                                <code>{k.key_id.slice(0, 8)}</code>
                                <span className="muted">Expires {new Date(k.expires_at).toLocaleString()}</span>
                            </span>
                            <button
                                className="btn small"
                                disabled={busy}
                                onClick={() =>
                                    void run(async () => {
                                        await api(url + '/' + k.key_id, undefined, 'DELETE');
                                        if (issued?.key_id === k.key_id) setIssued(undefined);
                                        setKeys((old) => old.filter((v) => v.key_id !== k.key_id));
                                    })
                                }
                            >
                                <Trash2 />
                                Revoke
                            </button>
                        </div>
                    ))
                )}
            </div>
        </Dialog>
    );
}
