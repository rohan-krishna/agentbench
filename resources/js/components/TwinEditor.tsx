import { useState } from 'react';
import { ValueInput } from './ProductEditor';
import type { Assertion, Config, Product, Twin } from '../types/worlds';
import { api, useTask } from './api';
import { Code, Alert } from './Console';
import { importOpenApi } from './openapi';

export function TwinEditor({ config, update }: { config: Config; update: (c: Config) => void }) {
    const product = config.product!;
    const twin = product.twin;
    const [source, setSource] = useState('');
    const [service, setService] = useState('');
    const [file, setFile] = useState<File>();
    const [report, setReport] = useState<{
        matched: boolean;
        proposal?: { action: string; guard: unknown };
        step: number;
        results: unknown[];
        error?: string;
    }>();
    const { busy, error, run } = useTask();
    function merge() {
        void run(async () => {
            if (!file || file.size > 2000000 || !/^[a-zA-Z][a-zA-Z0-9_-]{0,20}$/.test(service))
                throw Error('Choose a spec under 2 MB and a short service identifier.');
            if (twin?.fixtures?.some((f) => f.service === service) || twin?.routes.some((r) => r.service === service))
                throw Error('This service already exists.');
            const other = importOpenApi(await file.text()).config.product!;
            if (!other.twin) throw Error('No supported routes found.');
            const key = (name: string) => service + '_' + name;
            const next: Product = {
                collections: { ...product.collections },
                actions: { ...product.actions },
                twin: {
                    ...twin,
                    version: twin?.version ?? '1.0.0',
                    assertions: twin?.assertions ?? [],
                    scenarios: twin?.scenarios ?? {},
                    routes: [
                        ...(twin?.routes ?? []),
                        ...other.twin.routes.map((r) => ({
                            ...r,
                            service,
                            collection: key(r.collection),
                            action: r.action ? key(r.action) : undefined,
                        })),
                    ],
                },
            };
            for (const [k, v] of Object.entries(other.collections)) {
                if (Object.hasOwn(next.collections, key(k))) throw Error('Collection already exists.');
                next.collections[key(k)] = v;
            }
            for (const [k, v] of Object.entries(other.actions)) {
                if (Object.hasOwn(next.actions, key(k))) throw Error('Action already exists.');
                next.actions[key(k)] = { ...v, collection: key(v.collection) };
            }
            const draft = { ...config, product: next };
            await api('/worlds/previews', draft);
            update(draft);
            setReport(undefined);
            setService('');
        });
    }
    return (
        <div className="stack inset">
            <div className="split">
                <h2>Simulated services</h2>
                {twin && <strong>v{twin.version}</strong>}
            </div>
            {twin && (
                <>
                    <details>
                        <summary>
                            {twin.routes.length} mapped routes · {twin.assertions.length} outcome checks
                        </summary>
                        {twin.routes.map((r) => (
                            <p key={r.service + r.method + r.path}>
                                <code>
                                    {r.service} · {r.method} {r.path}
                                </code>{' '}
                                → {r.action ?? r.collection}
                            </p>
                        ))}
                        <p>Edit path and field mappings in JSON.</p>
                    </details>
                    <PackageEditor
                        product={product}
                        twin={twin}
                        change={(next) => {
                            update({ ...config, product: { ...product, twin: next } });
                            setReport(undefined);
                        }}
                    />
                    {!!Object.keys(twin.scenarios).length && (
                        <label>
                            Load bundled scenario
                            <select
                                value=""
                                onChange={(e) => {
                                    if (e.target.value) {
                                        update({ ...config, script: twin.scenarios[e.target.value] });
                                        setReport(undefined);
                                    }
                                }}
                            >
                                <option value="">Choose a scenario</option>
                                {Object.keys(twin.scenarios).map((k) => (
                                    <option key={k}>{k}</option>
                                ))}
                            </select>
                        </label>
                    )}
                    <details>
                        <summary>Compare a sanitized trace</summary>
                        <div className="stack">
                            <p>
                                Replay up to 64 steps on a fresh in-memory copy. Remove credentials and customer data
                                before uploading. Each request needs an expected status. Add a body for exact
                                comparison.
                            </p>
                            <input
                                type="file"
                                accept=".json"
                                aria-label="Trace JSON"
                                onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f)
                                        void run(async () => {
                                            if (f.size > 65536) throw Error('Trace exceeds 64 KiB.');
                                            setSource(await f.text());
                                            setReport(undefined);
                                        });
                                }}
                            />
                            <textarea
                                rows={6}
                                aria-label="Trace steps"
                                value={source}
                                onChange={(e) => {
                                    setSource(e.target.value);
                                    setReport(undefined);
                                }}
                                placeholder='[{"request":{"service":"main","method":"GET","path":"/orders"},"status":200}]'
                            />
                            <button
                                className="btn"
                                disabled={busy || !source.trim()}
                                onClick={() =>
                                    void run(async () => {
                                        setReport(undefined);
                                        setReport(await api('/trace-checks', { config, steps: JSON.parse(source) }));
                                    })
                                }
                            >
                                Compare trace
                            </button>
                            {report && (
                                <>
                                    <strong>
                                        {report.matched ? 'Matched through step ' : 'Mismatch at step '}
                                        {report.step}
                                    </strong>
                                    <Code data={report} />
                                    {report.proposal && (
                                        <>
                                            <p>
                                                The trace expected a conflict. This candidate rule would reject every{' '}
                                                {report.proposal.action} in the observed state. Check other cases before
                                                sharing.
                                            </p>
                                            <button
                                                className="btn"
                                                disabled={busy}
                                                onClick={() =>
                                                    void run(async () => {
                                                        const { action, guard } = report.proposal!;
                                                        const rule = product.actions[action];
                                                        const draft = {
                                                            ...config,
                                                            product: {
                                                                ...product,
                                                                actions: {
                                                                    ...product.actions,
                                                                    [action]: {
                                                                        ...rule,
                                                                        guards: [...(rule.guards ?? []), guard],
                                                                    },
                                                                },
                                                            },
                                                        };
                                                        await api('/worlds/previews', draft);
                                                        update(draft);
                                                        setReport(
                                                            await api('/trace-checks', {
                                                                config: draft,
                                                                steps: JSON.parse(source),
                                                            }),
                                                        );
                                                    })
                                                }
                                            >
                                                Apply guard and recheck
                                            </button>
                                        </>
                                    )}
                                </>
                            )}
                        </div>
                    </details>
                </>
            )}
            <details>
                <summary>Add a service from OpenAPI</summary>
                <div className="stack">
                    <p>
                        Each service gets a base URL and separate collections. Link actions across collections in JSON.
                        Review generated fields before publishing.
                    </p>
                    <label>
                        Service name
                        <input value={service} onChange={(e) => setService(e.target.value)} placeholder="payments" />
                    </label>
                    <input
                        type="file"
                        aria-label="Service specification"
                        accept=".yaml,.yml,.json"
                        onChange={(e) => setFile(e.target.files?.[0])}
                    />
                    <button className="btn" disabled={!service || !file || busy} onClick={merge}>
                        Add service
                    </button>
                </div>
            </details>
            <Alert error={error} />
        </div>
    );
}

function PackageEditor({ product, twin, change }: { product: Product; twin: Twin; change: (t: Twin) => void }) {
    const [draft, setDraft] = useState<Assertion>();
    const [index, select] = useState('');
    const fields = Object.entries(product.collections).flatMap(([collection, rows]) =>
        Object.entries(rows).map(([id, row]) => ({ collection, id, row })),
    );
    const record = index ? fields[Number(index)] : undefined;
    return (
        <details>
            <summary>Package version and outcome checks</summary>
            <div className="stack">
                <label>
                    Release version
                    <input value={twin.version} onChange={(e) => change({ ...twin, version: e.target.value })} />
                </label>
                {twin.assertions.map((a, i) => (
                    <div className="split" key={i}>
                        <code>
                            {a.collection}/{a.id} · {a.field} = {JSON.stringify(a.equals)}
                        </code>
                        <button
                            className="text-action"
                            onClick={() => change({ ...twin, assertions: twin.assertions.filter((_, j) => j !== i) })}
                        >
                            Remove check
                        </button>
                    </div>
                ))}
                <label>
                    Target record
                    <select
                        value={index}
                        onChange={(e) => {
                            select(e.target.value);
                            setDraft(undefined);
                        }}
                    >
                        <option value="">Choose a record</option>
                        {fields.map(({ collection, id }, i) => (
                            <option key={i} value={i}>
                                {collection} / {id}
                            </option>
                        ))}
                    </select>
                </label>
                {record && (
                    <label>
                        Target field
                        <select
                            value={draft?.field ?? ''}
                            onChange={(e) => {
                                const field = e.target.value;
                                setDraft(
                                    field
                                        ? {
                                              collection: record.collection,
                                              id: record.id,
                                              field,
                                              equals: record.row[field],
                                          }
                                        : undefined,
                                );
                            }}
                        >
                            <option value="">Choose a field</option>
                            {Object.keys(record.row).map((k) => (
                                <option key={k}>{k}</option>
                            ))}
                        </select>
                    </label>
                )}
                {draft && (
                    <>
                        <ValueInput
                            value={draft.equals}
                            set={(equals) => setDraft({ ...draft, equals })}
                            label="Expected value"
                        />
                        <button
                            className="btn"
                            disabled={twin.assertions.length >= 64}
                            onClick={() => {
                                change({ ...twin, assertions: [...twin.assertions, draft] });
                                setDraft(undefined);
                            }}
                        >
                            Add check
                        </button>
                    </>
                )}
            </div>
        </details>
    );
}
