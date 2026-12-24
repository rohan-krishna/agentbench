import { useState } from 'react';
import { Plus, Trash2, PencilLine } from 'lucide-react';
import { Alert, Dialog, Code } from './Console';
import { api, useTask } from './api';
import { inputs } from './ScenarioEditor';
import type { Config, Fields, Product, Scalar, FieldType, Rule } from '../types/worlds';

type EditorProps = { config: Config; update: (next: Config) => void };
type Field = { name: string; value: Scalar };
const kind = (value: Scalar): FieldType =>
    typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'integer' : 'string';
const blank = (type: string) => (type === 'integer' ? 0 : type === 'boolean' ? false : '');
const valid = (s: string) => /^[A-Za-z0-9_-]{1,64}$/.test(s) && !['__proto__', 'constructor', 'prototype'].includes(s);

export function ValueInput({ value, set, label }: { value: Scalar; set: (value: Scalar) => void; label: string }) {
    return (
        <label>
            {label}
            {typeof value === 'boolean' ? (
                <select value={String(value)} onChange={(e) => set(e.target.value === 'true')}>
                    <option>true</option>
                    <option>false</option>
                </select>
            ) : (
                <input
                    type={typeof value === 'number' ? 'number' : 'text'}
                    value={value}
                    onChange={(e) => set(typeof value === 'number' ? Number(e.target.value) : e.target.value)}
                />
            )}
        </label>
    );
}

export function ProductEditor({ config, update }: EditorProps) {
    const product = config.product!;
    const [dialog, setDialog] = useState<{
        mode: 'record' | 'collection' | 'action' | 'remove';
        collection: string;
        id?: string;
    }>();
    const { busy, error, run, setError } = useTask();
    function close() {
        setDialog(undefined);
        setError('');
    }
    const save = (product: Product) =>
        void run(async () => {
            const next = { ...config, product };
            await api('/worlds/previews', next);
            update(next);
            close();
        });
    return (
        <div className="stack">
            <div className="split">
                <h2>Starting records</h2>
                <button className="btn small" onClick={() => setDialog({ mode: 'collection', collection: '' })}>
                    <Plus />
                    New collection
                </button>
            </div>
            <p>
                Each record in a collection uses the same fields. Keep private data and live credentials out of your
                fixtures.
            </p>
            {Object.entries(product.collections).map(([name, rows]) => (
                <div className="inset stack tight" key={name}>
                    <div className="split">
                        <h3>{name}</h3>
                        <div className="row">
                            <button
                                className="btn small"
                                onClick={() => setDialog({ mode: 'record', collection: name })}
                            >
                                <Plus />
                                Add record
                            </button>
                            {Object.keys(product.collections).length > 1 && (
                                <button
                                    className="icon-btn"
                                    aria-label={'Remove collection ' + name}
                                    onClick={() => setDialog({ mode: 'remove', collection: name })}
                                >
                                    <Trash2 />
                                </button>
                            )}
                        </div>
                    </div>
                    <div className="table-wrap">
                        <table>
                            <thead>
                                <tr>
                                    <th>ID</th>
                                    {Object.keys(Object.values(rows)[0]).map((k) => (
                                        <th key={k}>{k}</th>
                                    ))}
                                    <th>Edit</th>
                                </tr>
                            </thead>
                            <tbody>
                                {Object.entries(rows).map(([id, fields]) => (
                                    <tr key={id}>
                                        <td>{id}</td>
                                        {Object.keys(Object.values(rows)[0]).map((k) => (
                                            <td key={k}>{String(fields[k])}</td>
                                        ))}
                                        <td>
                                            <button
                                                className="icon-btn"
                                                aria-label={'Edit ' + id}
                                                onClick={() => setDialog({ mode: 'record', collection: name, id })}
                                            >
                                                <PencilLine />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            ))}
            <div className="split">
                <h2>Business actions</h2>
                <button
                    className="btn small"
                    onClick={() => setDialog({ mode: 'action', collection: Object.keys(product.collections)[0] })}
                >
                    <Plus />
                    New action
                </button>
            </div>
            <p>
                Set conditions, update records and schedule follow-up actions. Use JSON for multi-record updates and
                linked fields.
            </p>
            {Object.entries(product.actions).map(([key, rule]) => (
                <details key={key} className="inset">
                    <summary>
                        {key} · {rule.description}
                        {rule.actor_only ? ' · Actor only' : ''}
                    </summary>
                    <Code data={rule} />
                    {
                        <button
                            className="text-action danger-text"
                            onClick={() => setDialog({ mode: 'remove', collection: rule.collection, id: key })}
                        >
                            Remove action
                        </button>
                    }
                </details>
            ))}
            {dialog && (
                <Dialog
                    wide
                    title={
                        dialog.mode === 'remove'
                            ? 'Remove ' + (dialog.id ?? dialog.collection)
                            : dialog.mode === 'action'
                              ? 'New action'
                              : dialog.mode === 'collection'
                                ? 'New collection'
                                : dialog.id
                                  ? 'Edit record'
                                  : 'Add record'
                    }
                    close={close}
                >
                    {dialog.mode === 'remove' ? (
                        <>
                            <p>
                                {dialog.id
                                    ? 'This removes the action from your draft.'
                                    : 'This removes the collection, its records and its actions from your draft.'}{' '}
                                Empty actions make a world read-only. Update dependent actions and scenario events
                                first.
                            </p>
                            <button
                                className="btn"
                                disabled={busy}
                                onClick={() => {
                                    const collections = { ...product.collections };
                                    if (!dialog.id) delete collections[dialog.collection];
                                    const actions = Object.fromEntries(
                                        Object.entries(product.actions).filter(([name, rule]) =>
                                            dialog.id ? name !== dialog.id : rule.collection !== dialog.collection,
                                        ),
                                    );
                                    save({ ...product, collections, actions });
                                }}
                            >
                                Remove from draft
                            </button>
                        </>
                    ) : dialog.mode === 'action' ? (
                        <ActionBuilder product={product} save={save} busy={busy} />
                    ) : (
                        <RecordBuilder
                            product={product}
                            save={save}
                            busy={busy}
                            collection={dialog.collection}
                            id={dialog.id}
                        />
                    )}
                    <Alert error={error} />
                </Dialog>
            )}
        </div>
    );
}

type BuilderProps = { product: Product; save: (v: Product) => void; busy: boolean };
function RecordBuilder({ product, collection, id, save, busy }: BuilderProps & { collection: string; id?: string }) {
    const [name, setName] = useState(collection);
    const [key, setKey] = useState(id ?? '');
    const existing = product.collections[collection] ?? {};
    const [fields, setFields] = useState<Field[]>(() =>
        collection
            ? Object.entries<Scalar>(existing[id ?? Object.keys(existing)[0]]).map(([name, value]) => ({
                  name,
                  value: id ? value : blank(kind(value)),
              }))
            : [{ name: 'status', value: 'open' }],
    );
    const change = (index: number, next: Field) => setFields(fields.map((f, i) => (index === i ? next : f)));
    const add = () => {
        const data = Object.fromEntries(fields.map((f) => [f.name, f.value]));
        save({ ...product, collections: { ...product.collections, [name]: { ...existing, [key]: data } } });
    };
    const ready =
        valid(name) &&
        valid(key) &&
        (!!collection || !Object.hasOwn(product.collections, name)) &&
        (!!id || !Object.hasOwn(existing, key)) &&
        fields.every((f) => valid(f.name)) &&
        new Set(fields.map((f) => f.name)).size === fields.length;
    return (
        <>
            <p>Use unique IDs with letters, numbers, hyphens or underscores.</p>
            <div className="fields">
                <label>
                    Collection
                    <input
                        value={name}
                        disabled={!!collection}
                        placeholder="orders"
                        onChange={(e) => setName(e.target.value)}
                    />
                </label>
                <label>
                    Record ID
                    <input
                        disabled={!!id}
                        value={key}
                        placeholder="order_01"
                        onChange={(e) => setKey(e.target.value)}
                    />
                </label>
            </div>
            {fields.map((f, i) =>
                collection ? (
                    <ValueInput key={i} label={f.name} value={f.value} set={(value) => change(i, { ...f, value })} />
                ) : (
                    <div key={i} className="record-field">
                        <label>
                            Field name
                            <input value={f.name} onChange={(e) => change(i, { ...f, name: e.target.value })} />
                        </label>
                        <label>
                            Type
                            <select
                                value={kind(f.value)}
                                onChange={(e) => change(i, { ...f, value: blank(e.target.value) })}
                            >
                                <option>string</option>
                                <option>integer</option>
                                <option>boolean</option>
                            </select>
                        </label>
                        <ValueInput label="Value" value={f.value} set={(value) => change(i, { ...f, value })} />
                        <button
                            disabled={fields.length === 1}
                            className="icon-btn"
                            aria-label={'Remove field ' + (i + 1)}
                            onClick={() => setFields(fields.filter((_, j) => i !== j))}
                        >
                            <Trash2 />
                        </button>
                    </div>
                ),
            )}
            <div className="actions">
                {id && Object.keys(existing).length > 1 && (
                    <button
                        className="text-action danger-text"
                        disabled={busy}
                        onClick={() => {
                            const rows = { ...existing };
                            delete rows[id];
                            save({ ...product, collections: { ...product.collections, [name]: rows } });
                        }}
                    >
                        Remove record
                    </button>
                )}
                {!collection && (
                    <button
                        className="btn"
                        disabled={fields.length >= 32}
                        onClick={() => setFields([...fields, { name: '', value: '' }])}
                    >
                        <Plus />
                        Add field
                    </button>
                )}
                <button className="btn primary" disabled={busy || !ready} onClick={add}>
                    Save record
                </button>
            </div>
        </>
    );
}
function sample(product: Product, name: string): Fields {
    return Object.values(product.collections[name])[0];
}
function ActionBuilder({ product, save, busy }: BuilderProps) {
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [collection, setCollection] = useState(Object.keys(product.collections)[0]);
    const data = sample(product, collection);
    const fields = Object.keys(data);
    const [field, setField] = useState(fields[0]);
    const [op, setOp] = useState('set');
    const [value, setValue] = useState<Scalar>(() => blank(kind(data[field])));
    const [source, setSource] = useState('constant');
    const [input, setInput] = useState('value');
    const [guard, setGuard] = useState('');
    const [expected, setExpected] = useState<Scalar>('');
    const [code, setCode] = useState('invalid_state');
    const [actor, setActor] = useState('all');
    const [create, setCreate] = useState(false);
    const [follow, setFollow] = useState('');
    const [delay, setDelay] = useState(60000);
    const [worker, setWorker] = useState('worker');
    const [parameters, setParameters] = useState<Fields>({});
    const actions = Object.entries(product.actions).filter(
        ([, rule]) => rule.collection === collection && !rule.create,
    );
    const variable = !create && source === 'input';
    function choose(key: string, row: Fields) {
        setField(key);
        setValue(blank(kind(row[key])));
        setOp('set');
    }
    const rule: Rule = {
        collection,
        description,
        actor_only: actor === 'actor',
        create,
        inputs: create
            ? Object.fromEntries(fields.map((key) => [key, kind(data[key])]))
            : variable
              ? { [input]: kind(value) }
              : {},
        guards: guard ? [{ left: { field: guard }, op: 'eq', right: expected, code }] : [],
        changes: create ? [] : [{ field, op, value: variable ? { input } : value }],
        follow_up: follow ? [{ action: follow, after_ms: delay, actor: worker, inputs: parameters }] : [],
    };
    const ready =
        valid(name) &&
        !Object.hasOwn(product.actions, name) &&
        !!description.trim() &&
        (!variable || valid(input)) &&
        (!follow ||
            (valid(worker) &&
                !['agent', 'operator'].includes(worker) &&
                Number.isInteger(delay) &&
                delay > 0 &&
                delay <= 2592000000)) &&
        (!guard || valid(code));
    return (
        <>
            <div className="fields">
                <label>
                    Action name
                    <input placeholder="approve" value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label>
                    Collection
                    <select
                        value={collection}
                        onChange={(e) => {
                            const row = sample(product, e.target.value);
                            setCollection(e.target.value);
                            choose(Object.keys(row)[0], row);
                            setGuard('');
                            setFollow('');
                        }}
                    >
                        {Object.keys(product.collections).map((k) => (
                            <option key={k}>{k}</option>
                        ))}
                    </select>
                </label>
            </div>
            <label>
                Description
                <input
                    value={description}
                    placeholder="Approve an open request."
                    onChange={(e) => setDescription(e.target.value)}
                />
            </label>
            <div className="fields">
                <label>
                    Behavior
                    <select
                        value={create ? 'create' : 'update'}
                        onChange={(e) => setCreate(e.target.value === 'create')}
                    >
                        <option value="update">Update existing record</option>
                        <option value="create">Create new record</option>
                    </select>
                </label>
                <label>
                    Available to
                    <select value={actor} onChange={(e) => setActor(e.target.value)}>
                        <option value="all">Agents and scripted actors</option>
                        <option value="actor">Scripted actors only</option>
                    </select>
                </label>
            </div>
            <div className="inset stack tight">
                <h3>Condition</h3>
                <div className="fields">
                    <label>
                        Required field
                        <select
                            value={guard}
                            onChange={(e) => {
                                setGuard(e.target.value);
                                setExpected(data[e.target.value] ?? '');
                            }}
                        >
                            <option value="">No condition</option>
                            {fields.map((k) => (
                                <option key={k}>{k}</option>
                            ))}
                        </select>
                    </label>
                    {guard && <ValueInput label="Must equal" value={expected} set={setExpected} />}
                </div>
                {guard && (
                    <label>
                        Conflict code
                        <input value={code} onChange={(e) => setCode(e.target.value)} />
                    </label>
                )}
            </div>
            {create ? (
                <div className="inset stack tight">
                    <h3>Required inputs</h3>
                    <p>Supply an unused record ID and all fields below. Conditions apply to the proposed record.</p>
                    <Code data={rule.inputs} />
                </div>
            ) : (
                <div className="inset stack tight">
                    <h3>Change</h3>
                    <div className="fields">
                        <label>
                            Target field
                            <select value={field} onChange={(e) => choose(e.target.value, data)}>
                                {fields.map((k) => (
                                    <option key={k}>{k}</option>
                                ))}
                            </select>
                        </label>
                        <label>
                            Operation
                            <select value={op} onChange={(e) => setOp(e.target.value)}>
                                <option>set</option>
                                {typeof data[field] === 'number' && (
                                    <>
                                        <option>add</option>
                                        <option>subtract</option>
                                    </>
                                )}
                            </select>
                        </label>
                        <label>
                            Source
                            <select value={source} onChange={(e) => setSource(e.target.value)}>
                                <option value="constant">Fixed value</option>
                                <option value="input">Request input</option>
                            </select>
                        </label>
                        {variable ? (
                            <label>
                                Input name
                                <input value={input} onChange={(e) => setInput(e.target.value)} />
                            </label>
                        ) : (
                            <ValueInput label="New value" value={value} set={setValue} />
                        )}
                    </div>
                </div>
            )}
            {!!actions.length && (
                <div className="inset stack tight">
                    <label>
                        Follow-up action
                        <select
                            value={follow}
                            onChange={(e) => {
                                const next = e.target.value;
                                setFollow(next);
                                setParameters(inputs(product.actions[next]));
                            }}
                        >
                            <option value="">No follow-up</option>
                            {actions.map(([key]) => (
                                <option key={key}>{key}</option>
                            ))}
                        </select>
                    </label>
                    {follow && (
                        <>
                            <p>Run on the same record after the delay, using the conditions in effect at that time.</p>
                            <div className="fields">
                                <label>
                                    Delay (ms)
                                    <input
                                        type="number"
                                        min={1}
                                        max={2592000000}
                                        value={delay}
                                        onChange={(e) => setDelay(Number(e.target.value))}
                                    />
                                </label>
                                <label>
                                    Actor name
                                    <input value={worker} onChange={(e) => setWorker(e.target.value)} />
                                </label>
                                {Object.entries(parameters).map(([key, v]) => (
                                    <ValueInput
                                        key={key}
                                        label={key}
                                        value={v}
                                        set={(next) => setParameters({ ...parameters, [key]: next })}
                                    />
                                ))}
                            </div>
                        </>
                    )}
                </div>
            )}
            <button
                className="btn primary"
                disabled={busy || !ready}
                onClick={() => save({ ...product, actions: { ...product.actions, [name]: rule } })}
            >
                Save action
            </button>
        </>
    );
}
