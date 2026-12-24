import { Plus, Trash2 } from 'lucide-react';
import type { Scenario, Script, Config, Product, Fields, Fault, Rule, Invocation } from '../types/worlds';
import { normal, scenario, pretty } from './api';
import { useState } from 'react';
import { Alert } from './Console';

export function JsonEditor<T>({
    label,
    value,
    onChange,
    invalid,
    rows = 14,
}: {
    label: string;
    value: T;
    onChange: (next: T) => void;
    invalid: (bad: boolean) => void;
    rows?: number;
}) {
    const [text, setText] = useState(() => pretty(value));
    const [error, setError] = useState('');
    return (
        <div className="stack tight">
            <label>
                {label}
                <textarea
                    className="json-editor"
                    spellCheck={false}
                    rows={rows}
                    value={text}
                    onChange={(e) => {
                        setText(e.target.value);
                        try {
                            const data = JSON.parse(e.target.value) as T;
                            if (!data || typeof data !== 'object' || Array.isArray(data))
                                throw Error('Enter a JSON object.');
                            onChange(data);
                            setError('');
                            invalid(false);
                        } catch (err) {
                            setError(err instanceof Error ? err.message : 'Invalid JSON');
                            invalid(true);
                        }
                    }}
                />
            </label>
            <Alert error={error} />
        </div>
    );
}
export function inputs(rule?: Rule): Fields {
    return Object.fromEntries(
        Object.entries(rule?.inputs ?? {}).map(([key, kind]) => [
            key,
            kind === 'integer' ? 1 : kind === 'boolean' ? false : '',
        ]),
    );
}
export function defaultCall(product: Product, action = Object.keys(product.actions)[0]): Invocation {
    const rule = product.actions[action];
    return {
        action,
        record_id: rule?.create ? 'new_record' : (Object.keys(product.collections[rule?.collection] ?? {})[0] ?? ''),
        inputs: inputs(rule),
    };
}
export function ActionForm({
    product,
    value,
    change,
    agent = false,
}: {
    product: Product;
    value: Invocation;
    change: (v: Invocation) => void;
    agent?: boolean;
}) {
    const rule = product.actions[value.action];
    const fields = value.inputs ?? {};
    return (
        <>
            <label>
                Action
                <select value={value.action} onChange={(e) => change(defaultCall(product, e.target.value))}>
                    {Object.entries(product.actions)
                        .filter(([, r]) => !agent || !r.actor_only)
                        .map(([key]) => (
                            <option key={key}>{key}</option>
                        ))}
                </select>
            </label>
            <label>
                Record ID
                {rule?.create ? (
                    <input value={value.record_id} onChange={(e) => change({ ...value, record_id: e.target.value })} />
                ) : (
                    <select value={value.record_id} onChange={(e) => change({ ...value, record_id: e.target.value })}>
                        {Object.keys(product.collections[rule?.collection] ?? {}).map((key) => (
                            <option key={key}>{key}</option>
                        ))}
                    </select>
                )}
            </label>
            {Object.entries(rule?.inputs ?? {}).map(([key, kind]) => {
                const update = (v: string | number | boolean) => change({ ...value, inputs: { ...fields, [key]: v } });
                return (
                    <label key={key}>
                        {key}
                        {kind === 'boolean' ? (
                            <select value={String(fields[key])} onChange={(e) => update(e.target.value === 'true')}>
                                <option>true</option>
                                <option>false</option>
                            </select>
                        ) : (
                            <input
                                type={kind === 'integer' ? 'number' : 'text'}
                                value={String(fields[key] ?? '')}
                                onChange={(e) => update(kind === 'integer' ? Number(e.target.value) : e.target.value)}
                            />
                        )}
                    </label>
                );
            })}
        </>
    );
}
function FaultSelect({ value, change }: { value: Fault; change: (v: Fault) => void }) {
    return (
        <label>
            One-time fault
            <select value={value ?? ''} onChange={(e) => change((e.target.value || null) as Fault)}>
                <option value="">No fault</option>
                <option value="timeout_after_commit">504 · Timeout after commit</option>
                <option value="unavailable_before_commit">503 · Unavailable before commit</option>
            </select>
        </label>
    );
}
export function ScenarioEditor({
    config,
    value,
    change,
}: {
    config: Config;
    value: Scenario;
    change: (v: Scenario) => void;
}) {
    const product = config.product;
    const ids = Array.from(
        { length: Math.max(2, Math.min(config.account_count ?? 2, 100)) },
        (_, i) => 'acct_' + String(i + 1).padStart(3, '0'),
    );
    const replace = (index: number, next: Script) =>
        change({ ...value, events: value.events.map((item, i) => (index === i ? next : item)) });
    function initial(kind: string, after_ms: number): Script {
        if (kind === 'set_fault') return { kind, after_ms, fault: 'timeout_after_commit' };
        if (kind === 'run_action' && product)
            return { kind, after_ms, actor: 'other_user', invocation: defaultCall(product) };
        if (kind === 'customer_transfer') return { kind, after_ms, from: ids[0], to: ids[1], amount_paise: 50000 };
        return { kind: kind === 'unfreeze' ? 'unfreeze' : 'freeze', after_ms, account_id: ids[0] };
    }
    return (
        <div className="stack">
            <div className="presets">
                {(
                    [
                        'normal',
                        'timeout_after_commit',
                        'unavailable_before_commit',
                        ...(!product ? ['review_race' as const] : []),
                    ] as const
                ).map((key, i) => (
                    <button
                        type="button"
                        key={key}
                        className="btn small"
                        aria-pressed={pretty(scenario({ ...config, script: null, scenario: key })) === pretty(value)}
                        onClick={() => change(scenario({ ...config, script: null, scenario: key }))}
                    >
                        {['Normal', 'Timeout', 'Unavailable', 'Review race'][i]}
                    </button>
                ))}
            </div>
            <div className="fields">
                <FaultSelect value={value.fault} change={(fault) => change({ ...value, fault })} />
                {!product && (
                    <label>
                        Reviewer policy
                        <select
                            value={value.review_policy}
                            onChange={(e) =>
                                change({ ...value, review_policy: e.target.value === 'deny' ? 'deny' : 'allow' })
                            }
                        >
                            <option value="allow">Approve if eligible</option>
                            <option value="deny">Deny all</option>
                        </select>
                    </label>
                )}
            </div>
            <div className="split">
                <h3>
                    Scheduled events <span className="muted">{value.events.length}</span>
                </h3>
                <button
                    className="btn small"
                    onClick={() =>
                        change({
                            ...value,
                            events: [
                                ...value.events,
                                initial(
                                    product
                                        ? Object.keys(product.actions).length
                                            ? 'run_action'
                                            : 'set_fault'
                                        : 'freeze',
                                    30000,
                                ),
                            ],
                        })
                    }
                >
                    <Plus />
                    Add event
                </button>
            </div>
            {!value.events.length && (
                <p className="hint">Schedule another actor to change records when the clock advances.</p>
            )}
            {value.events.map((item, i) => {
                const update = (next: Script) => replace(i, next);
                const account = (name: string, id: string, set: (id: string) => void) => (
                    <label>
                        {name}
                        <select value={id} onChange={(e) => set(e.target.value)}>
                            {ids.map((n) => (
                                <option key={n}>{n}</option>
                            ))}
                        </select>
                    </label>
                );
                return (
                    <div key={i} className="event-edit stack tight">
                        <div className="split">
                            <b>Event {i + 1}</b>
                            <button
                                className="icon-btn"
                                aria-label={'Remove event ' + (i + 1)}
                                onClick={() =>
                                    change({ ...value, events: value.events.filter((_, index) => index !== i) })
                                }
                            >
                                <Trash2 />
                            </button>
                        </div>
                        <div className="fields">
                            <label>
                                After (ms)
                                <input
                                    type="number"
                                    min="1"
                                    max="2592000000"
                                    value={item.after_ms}
                                    onChange={(e) => update({ ...item, after_ms: Number(e.target.value) })}
                                />
                            </label>
                            <label>
                                Event
                                <select
                                    value={item.kind}
                                    onChange={(e) => update(initial(e.target.value, item.after_ms))}
                                >
                                    {product ? (
                                        Object.keys(product.actions).length > 0 && (
                                            <option value="run_action">Run action</option>
                                        )
                                    ) : (
                                        <>
                                            <option value="freeze">Freeze</option>
                                            <option value="unfreeze">Unfreeze</option>
                                            <option value="customer_transfer">Customer transfer</option>
                                        </>
                                    )}
                                    <option value="set_fault">Set fault</option>
                                </select>
                            </label>
                            {(item.kind === 'freeze' || item.kind === 'unfreeze') &&
                                account('Account', item.account_id, (account_id) => update({ ...item, account_id }))}
                            {item.kind === 'customer_transfer' && (
                                <>
                                    {account('From', item.from, (from) => update({ ...item, from }))}
                                    {account('To', item.to, (to) => update({ ...item, to }))}
                                    <label>
                                        Amount in paise
                                        <input
                                            type="number"
                                            value={item.amount_paise}
                                            onChange={(e) => update({ ...item, amount_paise: Number(e.target.value) })}
                                        />
                                    </label>
                                </>
                            )}
                            {item.kind === 'set_fault' && (
                                <FaultSelect value={item.fault} change={(fault) => update({ ...item, fault })} />
                            )}
                            {item.kind === 'run_action' && product && (
                                <>
                                    <label>
                                        Actor
                                        <input
                                            value={item.actor}
                                            onChange={(e) => update({ ...item, actor: e.target.value })}
                                        />
                                    </label>
                                    <ActionForm
                                        product={product}
                                        value={item.invocation}
                                        change={(invocation) => update({ ...item, invocation })}
                                    />
                                </>
                            )}
                        </div>
                    </div>
                );
            })}
            {!!value.events.length && (
                <button className="text-action" onClick={() => change({ ...value, events: normal.events })}>
                    Clear events
                </button>
            )}
        </div>
    );
}
