import { TwinEditor } from '../../components/TwinEditor';
import { ImportOpenApi } from '../../components/ImportOpenApi';
import { Link, router } from '@inertiajs/react';
import { ArrowLeft, ArrowRight, Check, FileCode2, Save, Play, ChevronRight, ClipboardCheck } from 'lucide-react';
import { useState, useEffect } from 'react';
import { Shell, Alert, Code, Tabs } from '../../components/Console';
import { api, bank, scenario, useTask, message, normal } from '../../components/api';
import { WorldArt } from '../../components/WorldArt';
import { JsonEditor, ScenarioEditor } from '../../components/ScenarioEditor';
import { ProductEditor } from '../../components/ProductEditor';
import { SaveDesign } from '../../components/SaveDesign';
import type { Config, Listing, Detail, Scenario, World, State } from '../../types/worlds';

const custom: Config = {
    name: 'My product',
    template: 'product.v1',
    product: {
        collections: { requests: { req_01: { status: 'open' } } },
        actions: {
            close: {
                collection: 'requests',
                description: 'Close an open request.',
                guards: [{ left: { field: 'status' }, op: 'eq', right: 'open', code: 'already_closed' }],
                changes: [{ field: 'status', op: 'set', value: 'closed' }],
            },
        },
    },
    script: normal,
};
const parseConfig = (v: Config) => {
    if (!v.name || typeof v.name !== 'string' || !['product.v1', 'banking.v1'].includes(v.template))
        throw Error('Include a name and a supported template.');
    if (v.template === 'product.v1' && (!v.product?.actions || !v.product.collections))
        throw Error('Include product collections and actions.');
    if (v.account_count !== undefined && typeof v.account_count !== 'number')
        throw Error('Account count must be a number.');
    if (v.script && !Array.isArray(v.script.events)) throw Error('Include a list of scenario events.');
    return { ...bank, ...v };
};
export default function Create({ starters }: { starters: Listing[] }) {
    const [importing, setImporting] = useState(false);
    const [config, setConfig] = useState<Config>(bank);
    const [selected, setSelected] = useState('bank');
    const [loading, setLoading] = useState(true);
    const [tab, setTab] = useState('Setup');
    const [bad, setBad] = useState(false);
    const [preview, setPreview] = useState<State>();
    const [save, setSave] = useState<'world' | 'scenario'>();
    const [jsonKey, setJsonKey] = useState(0);
    const { error, run, busy, setError } = useTask();
    const templates = starters.filter((t) => t.kind === 'world').reverse();
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const from = params.get('from'),
            copy = params.get('copy');
        const load = async () => {
            if (from) {
                const listing = await api<Listing>('/marketplace/' + encodeURIComponent(from));
                if (listing.kind === 'world') {
                    setConfig({ ...bank, ...(listing.definition as Config) });
                    setSelected(listing.starter ? listing.id : 'copy');
                } else {
                    setConfig({ ...bank, name: listing.title, script: listing.definition as Scenario });
                    setTab('Scenario');
                }
            } else if (copy) {
                const world = await api<Detail>('/worlds/' + encodeURIComponent(copy));
                setConfig({ ...world.config, name: world.name.slice(0, 95) + ' copy' });
                setSelected('copy');
            } else if (params.has('scenario')) setTab('Scenario');
        };
        void load()
            .catch((e) => setError(message(e)))
            .finally(() => setLoading(false));
    }, [setError]);
    function change(next: Config) {
        setConfig(next);
        setPreview(undefined);
        setError('');
    }
    function choose(id: string) {
        const starter = templates.find((t) => t.id === id);
        const cfg = starter ? (starter.definition as Config) : custom;
        setSelected(id);
        change({ ...bank, ...cfg });
        setBad(false);
        setJsonKey((n) => n + 1);
    }
    const product = config.template === 'product.v1';
    const cfgScenario = scenario(config);
    const validate = () =>
        run(async () => {
            setPreview(await api<State>('/worlds/previews', config));
        });
    const open = (next: string) => {
        if (tab === next || busy) return;
        if (tab === 'JSON' && next !== 'JSON') {
            if (bad) return;
            void run(async () => {
                await api('/worlds/previews', config);
                setTab(next);
            });
        } else {
            setTab(next);
            setJsonKey((n) => n + 1);
        }
    };
    return (
        <Shell title="New world">
            <Link className="back" href="/worlds">
                <ArrowLeft />
                Worlds
            </Link>
            <div className="page-head">
                <div>
                    <h1>New world</h1>
                    <p>Set the starting conditions for a private simulation.</p>
                </div>
                <button className="btn" disabled={busy || loading} onClick={() => setImporting(true)}>
                    <FileCode2 />
                    Import OpenAPI
                </button>
            </div>
            {importing && (
                <ImportOpenApi
                    close={() => setImporting(false)}
                    apply={(next) => {
                        change({ ...bank, ...next });
                        setSelected('copy');
                        setTab('Product');
                        setBad(false);
                        setJsonKey((n) => n + 1);
                        setImporting(false);
                    }}
                />
            )}
            {loading ? (
                <p>Loading definition…</p>
            ) : (
                <div className="editor-grid">
                    <section className="panel stack">
                        <Tabs
                            items={product ? ['Setup', 'Product', 'Scenario', 'JSON'] : ['Setup', 'Scenario', 'JSON']}
                            selected={tab}
                            change={open}
                        />
                        {tab === 'Setup' && (
                            <>
                                <div className="stack tight">
                                    <h3>Starting template</h3>
                                    <div className="templates">
                                        {[...templates, { id: 'custom', title: 'Custom product' }].map((t) => (
                                            <button
                                                type="button"
                                                key={t.id}
                                                className="template"
                                                aria-pressed={selected === t.id}
                                                onClick={() => choose(t.id)}
                                            >
                                                <WorldArt name={t.id} mini />
                                                <span>{t.title}</span>
                                                {selected === t.id && <Check />}
                                            </button>
                                        ))}
                                    </div>
                                    {selected === 'copy' && (
                                        <p>Using a copy of an existing definition. Selecting a template replaces it.</p>
                                    )}
                                </div>
                                <label>
                                    World name
                                    <input
                                        maxLength={100}
                                        value={config.name}
                                        onChange={(e) => change({ ...config, name: e.target.value })}
                                    />
                                </label>
                                <div className="fields">
                                    <label>
                                        Virtual start (UTC)
                                        <input
                                            type="datetime-local"
                                            step={1}
                                            value={config.start_at?.replace('Z', '')}
                                            onChange={(e) =>
                                                change({
                                                    ...config,
                                                    start_at:
                                                        e.target.value + (e.target.value.length === 16 ? ':00Z' : 'Z'),
                                                })
                                            }
                                        />
                                    </label>
                                    {!product && (
                                        <>
                                            <label>
                                                Seed
                                                <input
                                                    type="number"
                                                    min="0"
                                                    max="2147483647"
                                                    value={config.seed}
                                                    onChange={(e) =>
                                                        change({ ...config, seed: Number(e.target.value) })
                                                    }
                                                />
                                            </label>
                                            <label>
                                                Accounts
                                                <input
                                                    type="number"
                                                    min="2"
                                                    max="100"
                                                    value={config.account_count}
                                                    onChange={(e) =>
                                                        change({ ...config, account_count: Number(e.target.value) })
                                                    }
                                                />
                                            </label>
                                            <label>
                                                Approval threshold (paise)
                                                <input
                                                    type="number"
                                                    min="1"
                                                    value={config.approval_threshold_paise}
                                                    onChange={(e) =>
                                                        change({
                                                            ...config,
                                                            approval_threshold_paise: Number(e.target.value),
                                                        })
                                                    }
                                                />
                                            </label>
                                        </>
                                    )}
                                </div>
                                {product && (
                                    <div className="inset stack tight">
                                        <div className="split">
                                            <h3>Product logic</h3>
                                            <button className="btn small" onClick={() => open('JSON')}>
                                                <FileCode2 />
                                                Edit JSON
                                            </button>
                                        </div>
                                        <p>
                                            Edit initial records, add actions or customize the complete JSON definition.
                                        </p>
                                        {Object.entries(config.product!.actions).map(([name, rule]) => (
                                            <div className="rule" key={name}>
                                                <code>{name}</code>
                                                <span>
                                                    {rule.description} {rule.actor_only ? 'Actor only.' : ''}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <div className="actions">
                                    {product && (
                                        <button className="btn" onClick={() => open('Product')}>
                                            Edit product
                                        </button>
                                    )}
                                    <button className="btn" onClick={() => open('Scenario')}>
                                        Configure scenario
                                        <ChevronRight />
                                    </button>
                                </div>
                            </>
                        )}
                        {tab === 'Product' && product && (
                            <>
                                <TwinEditor config={config} update={change} />
                                <ProductEditor config={config} update={change} />
                            </>
                        )}
                        {tab === 'Scenario' && (
                            <>
                                <div>
                                    <h2>Scenario</h2>
                                    <p>
                                        Choose a preset or combine faults and scheduled actions. Offsets start at world
                                        creation.
                                    </p>
                                </div>
                                <ScenarioEditor
                                    config={config}
                                    value={cfgScenario}
                                    change={(script) => change({ ...config, scenario: 'normal', script })}
                                />
                                <div className="actions">
                                    <button className="btn" onClick={() => setSave('scenario')}>
                                        <Save />
                                        Save scenario
                                    </button>
                                </div>
                            </>
                        )}
                        {tab === 'JSON' && (
                            <>
                                <div>
                                    <h2>World definition</h2>
                                    <p>Paste a complete definition or edit the template. Use synthetic values only.</p>
                                </div>
                                <details>
                                    <summary>Rule reference</summary>
                                    <p>
                                        Each collection contains records with identical fields. Use strings, booleans
                                        and safe integers. Actions can check eq, ne, gt, gte, lt or lte and then set,
                                        add or subtract. Values come from literals, inputs or record fields. Use
                                        actor_only to hide an action from agents. Related records use collection and
                                        via. A follow_up schedules a named action on the same record after a delay in
                                        milliseconds.
                                    </p>
                                    <Code data={custom.product} />
                                </details>
                                <JsonEditor
                                    key={jsonKey}
                                    label="Configuration JSON"
                                    rows={24}
                                    value={config}
                                    onChange={(next) => change(parseConfig(next))}
                                    invalid={setBad}
                                />
                                <button
                                    className="btn"
                                    onClick={() => {
                                        setJsonKey((n) => n + 1);
                                        setBad(false);
                                    }}
                                >
                                    Format last valid JSON
                                </button>
                            </>
                        )}
                    </section>
                    <aside className="panel stack sticky">
                        <WorldArt name={product ? selected : 'bank'} />
                        <div>
                            <div className="eyebrow">{config.template}</div>
                            <h2>{config.name || 'Untitled world'}</h2>
                        </div>
                        <div className="facts">
                            <span>Environment</span>
                            <b>{product ? 'Custom product' : 'Simulated bank'}</b>
                            <span>Initial fault</span>
                            <b>
                                {cfgScenario.fault === 'timeout_after_commit'
                                    ? 'Timeout'
                                    : cfgScenario.fault
                                      ? 'Unavailable'
                                      : 'None'}
                            </b>
                            <span>Scheduled events</span>
                            <b>{cfgScenario.events?.length ?? 0}</b>
                            {!product && (
                                <>
                                    <span>Accounts</span>
                                    <b>{config.account_count}</b>
                                </>
                            )}
                        </div>
                        <button className="btn" disabled={busy || bad} onClick={() => void validate()}>
                            <ClipboardCheck />
                            Validate & preview
                        </button>
                        {preview && (
                            <details open>
                                <summary>Valid · initial state</summary>
                                <Code data={preview.product?.data.collections ?? preview.accounts} />
                            </details>
                        )}
                        <Alert error={error} />
                        <button
                            disabled={busy || bad || !config.name.trim()}
                            className="btn primary large"
                            onClick={() =>
                                void run(async () => {
                                    const w = await api<World>('/worlds', config);
                                    router.visit('/worlds/' + w.id);
                                })
                            }
                        >
                            <Play />
                            Create world
                            <ArrowRight />
                        </button>
                        <button disabled={busy || bad} className="text-action" onClick={() => setSave('world')}>
                            Save to library
                        </button>
                    </aside>
                </div>
            )}
            {save && <SaveDesign kind={save} config={config} close={() => setSave(undefined)} />}
        </Shell>
    );
}
