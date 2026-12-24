import { Link } from '@inertiajs/react';
import { useState, useEffect, useCallback, useRef } from 'react';
import {
    ArrowLeft,
    ArrowRight,
    Camera,
    Cable,
    Clock3,
    FastForward,
    GitFork,
    History,
    RefreshCcw,
    RotateCcw,
    Route,
    Save,
    ShieldCheck,
    X,
} from 'lucide-react';
import { Alert, Code, Dialog, Shell } from '../../components/Console';
import { Timeline, Records } from '../../components/Records';
import { Connection } from '../../components/Connection';
import { SaveDesign } from '../../components/SaveDesign';
import { ScenarioEditor } from '../../components/ScenarioEditor';
import { api, label, message, scenario, useTask } from '../../components/api';
import type { Detail, State, Exchange, Snapshot, Verification, World, Scenario, Script } from '../../types/worlds';

type Log = { exchanges: Exchange[]; next_cursor: number | null; step: number };
type Modal =
    | 'connect'
    | 'snapshot'
    | 'restore'
    | 'reset'
    | 'scenario'
    | 'save'
    | 'clock'
    | 'saveScenario'
    | 'verify'
    | 'definition';
const pageSize = 50;
function remainingScenario(state: State): Scenario {
    const events: Script[] = [];
    for (const { due_ms, action } of state.pending) {
        const after_ms = due_ms - state.elapsed_ms;
        if (action.kind === 'review' || action.kind === 'follow_up') continue;
        if (action.kind === 'customer_transfer') {
            const { from, to, amount_paise } = action.payment;
            events.push({ kind: action.kind, after_ms, from, to, amount_paise });
        } else if (action.kind === 'run_action') {
            events.push({ kind: action.kind, after_ms, actor: action.actor, invocation: action.invocation });
        } else if (action.kind === 'set_fault') {
            events.push({ kind: action.kind, after_ms, fault: action.fault });
        } else {
            events.push({ kind: action.kind, after_ms, account_id: action.account_id });
        }
    }
    return { version: 1, review_policy: state.review_policy, fault: state.fault, events };
}
export default function Show({ world }: { world: Detail }) {
    const path = '/worlds/' + world.id;
    const [active, setActive] = useState(world.generation);
    const [selection, select] = useState(world.generation);
    const [epoch, setEpoch] = useState(0);
    const [state, setState] = useState<State>();
    const [snaps, setSnaps] = useState<Snapshot[]>([]);
    const [rows, setRows] = useState<Exchange[]>([]);
    const [conflict, setConflict] = useState(false);
    const [modal, setModal] = useState<Modal>();
    const [source, setSource] = useState<Snapshot>();
    const [name, setName] = useState('');
    const [ms, setMs] = useState(1000);
    const [script, setScript] = useState<Scenario>(() => scenario(world.config));
    const [report, setReport] = useState<Verification>();
    const [loadError, setLoadError] = useState('');
    const [notice, setNotice] = useState('');
    const { run, error, busy, setError } = useTask();
    const history = path + '/generations/' + selection;
    const live = selection === active && !conflict;
    const refreshRef = useRef<() => void>(() => {});
    const refresh = useCallback(() => refreshRef.current(), []);
    const close = () => {
        setModal(undefined);
        setError('');
    };
    const open = (which: Modal) => {
        if (which === 'scenario' && state) setScript(remainingScenario(state));
        setModal(which);
        setError('');
        setNotice('');
    };
    function change(n: number) {
        setState(undefined);
        setRows([]);
        setConflict(false);
        select(n);
        setEpoch((v) => v + 1);
        close();
    }
    useEffect(() => {
        const abort = new AbortController();
        const { signal } = abort;
        let high = -1;
        let loading = false,
            queued = false;
        const get = <T,>(url: string) => api<T>(url, undefined, 'GET', signal);
        async function poll(force = false) {
            if (signal.aborted || (!force && document.hidden)) return;
            if (loading) {
                queued = queued || force;
                return;
            }
            loading = true;
            try {
                const [w, saved] = await Promise.all([
                    get<World>(path),
                    get<{ snapshots: Snapshot[] }>(path + '/snapshots'),
                ]);
                if (signal.aborted) return;
                setSnaps(saved.snapshots);
                if (w.generation !== active) {
                    setActive(w.generation);
                    setConflict(true);
                    setModal(undefined);
                }
                if (high === -1 || force || (selection === w.generation && high !== w.step)) {
                    const next = await get<State>(history + '/state');
                    if (signal.aborted) return;
                    let after = high === -1 ? Math.max(0, next.step - pageSize) : high;
                    const log: Exchange[] = [];
                    while (after < next.step) {
                        const page = await get<Log>(
                            history + '/exchanges?after_step=' + after + '&limit=' + Math.min(100, next.step - after),
                        );
                        if (!page.exchanges.length) throw Error('Incomplete exchange history. Refresh to retry.');
                        log.push(...page.exchanges);
                        after = log[log.length - 1].step;
                    }
                    if (signal.aborted) return;
                    const additions = log.reverse();
                    if (high === -1) setRows(additions);
                    else if (additions.length) setRows((old) => [...additions, ...old]);
                    high = next.step;
                    setState(next);
                }
                setLoadError('');
            } catch (e) {
                if (!signal.aborted) setLoadError(message(e));
            } finally {
                loading = false;
                if (queued) {
                    queued = false;
                    void poll(true);
                }
            }
        }
        const tick = () => void poll();
        refreshRef.current = () => void poll(true);
        tick();
        const interval = selection === active ? setInterval(tick, 2500) : undefined;
        document.addEventListener('visibilitychange', tick);
        return () => {
            abort.abort();
            clearInterval(interval);
            document.removeEventListener('visibilitychange', tick);
        };
    }, [path, history, selection, active, epoch]);
    const mutate = async (resource: string, body: object, success: string) => {
        const result = await api<World>(path + '/' + resource, { generation: selection, ...body });
        if (result.generation !== selection) {
            setActive(result.generation);
            change(result.generation);
        } else {
            close();
            refresh();
        }
        setNotice(success);
    };
    const advance = (by_ms: number) =>
        run(() => mutate('advances', { by_ms }, 'Clock advanced by ' + by_ms / 1000 + ' seconds.'));
    const more = () =>
        run(async () => {
            const end = rows[rows.length - 1].step - 1;
            const page = await api<Log>(
                history + '/exchanges?after_step=' + Math.max(0, end - pageSize) + '&limit=' + Math.min(end, pageSize),
            );
            setRows((old) =>
                old.length && old[old.length - 1].step === end + 1 ? [...old, ...page.exchanges.reverse()] : old,
            );
        });
    const reset = modal === 'reset';
    const changed = () =>
        run(() =>
            mutate(
                reset ? 'resets' : 'restores',
                reset ? {} : { snapshot_id: source?.id },
                'New generation started. Issue a new agent token to reconnect.',
            ),
        );
    return (
        <Shell title={world.name}>
            <Link className="back" href="/worlds">
                <ArrowLeft />
                Worlds
            </Link>
            <div className="page-head detail-head">
                <div>
                    <div className="eyebrow">
                        {world.template === 'banking.v1' ? 'Simulated bank' : 'Simulated product'} <span> / </span>{' '}
                        {world.template}
                    </div>
                    <h1>{world.name}</h1>
                </div>
                <div className="row">
                    <select value={selection} aria-label="Generation" onChange={(e) => change(Number(e.target.value))}>
                        {Array.from({ length: active }, (_, i) => active - i).map((n) => (
                            <option value={n} key={n}>
                                Generation {n}
                                {n === active ? ' · current' : ''}
                            </option>
                        ))}
                    </select>
                    {live && (
                        <button className="btn primary" disabled={!state} onClick={() => open('connect')}>
                            <Cable />
                            Connect agent
                        </button>
                    )}
                </div>
            </div>
            {!live && (
                <div className="notice">
                    {conflict ? 'Another operator session changed this world. ' : ''}Generation {selection} is
                    read-only.
                    <button className="text-action" onClick={() => change(active)}>
                        View current generation
                        <ArrowRight />
                    </button>
                </div>
            )}
            {notice && (
                <div className="notice" role="status">
                    {notice}
                    <button className="icon-btn" aria-label="Dismiss" onClick={() => setNotice('')}>
                        <X />
                    </button>
                </div>
            )}
            <Alert error={loadError || (!modal ? error : '')} />
            {!state ? (
                <div className="panel empty">
                    <p>{loadError ? 'Unable to load world.' : 'Loading simulation…'}</p>
                    {loadError && (
                        <button className="btn" onClick={refresh}>
                            Retry
                        </button>
                    )}
                </div>
            ) : (
                <>
                    {!!state.checks?.length && (
                        <details className="inset">
                            <summary>
                                Outcome checks · {state.checks.filter((c) => c.passed).length} of {state.checks.length}{' '}
                                passed
                            </summary>
                            {state.checks.map(({ expected: e, actual, passed }, i) => (
                                <p key={i}>
                                    {passed ? 'Pass' : 'Fail'} · {e.collection}/{e.id} · {e.field} expected{' '}
                                    {JSON.stringify(e.equals)}, got {JSON.stringify(actual)}
                                </p>
                            ))}
                        </details>
                    )}
                    <div className="clock-bar">
                        <div className="clock">
                            <Clock3 />
                            <span>
                                <small>Virtual time · UTC</small>
                                <b>
                                    {state.virtual_time.slice(11, -1)} <span>{state.virtual_time.slice(0, 10)}</span>
                                </b>
                            </span>
                        </div>
                        <div className="clock">
                            <span>
                                <small>Step</small>
                                <b>{state.step}</b>
                            </span>
                        </div>
                        {live && (
                            <div className="row">
                                <button className="btn" disabled={busy} onClick={() => void advance(30000)}>
                                    <FastForward />
                                    30s
                                </button>
                                <button className="btn" disabled={busy} onClick={() => void advance(60000)}>
                                    <FastForward />
                                    60s
                                </button>
                                <button className="btn" onClick={() => open('clock')}>
                                    Custom
                                </button>
                            </div>
                        )}
                    </div>
                    <div className="detail-grid">
                        <div className="stack">
                            <Records state={state} />
                            <Timeline
                                key={history}
                                rows={rows}
                                path={history}
                                start={state.start_at}
                                more={() => void more()}
                            />
                        </div>
                        <aside className="stack">
                            <section className="panel stack">
                                <div className="split">
                                    <h2>Scenario</h2>
                                    {live && (
                                        <button className="btn small" onClick={() => open('scenario')}>
                                            <Route />
                                            Install
                                        </button>
                                    )}
                                </div>
                                <div className="facts">
                                    <span>Next fault</span>
                                    <b>{state.fault ? label(state.fault) : 'None'}</b>
                                    {!state.product && (
                                        <>
                                            <span>Reviewer</span>
                                            <b>{state.review_policy}</b>
                                        </>
                                    )}
                                    <span>Pending events</span>
                                    <b>{state.pending.length}</b>
                                </div>
                                {state.pending.length > 0 && (
                                    <div className="schedule">
                                        {state.pending.map((p) => (
                                            <details key={p.insertion_seq}>
                                                <summary>
                                                    +{(p.due_ms - state.elapsed_ms) / 1000}s · {label(p.action.kind)}
                                                </summary>
                                                <Code data={p.action} />
                                            </details>
                                        ))}
                                    </div>
                                )}
                            </section>
                            <section className="panel stack">
                                <div className="split">
                                    <h2>Snapshots</h2>
                                    {live && (
                                        <button
                                            className="btn small"
                                            disabled={snaps.length >= 20}
                                            onClick={() => open('snapshot')}
                                        >
                                            <Camera />
                                            Take snapshot
                                        </button>
                                    )}
                                </div>
                                {!snaps.length ? (
                                    <p>Save the current clock, records and pending work to restore later.</p>
                                ) : (
                                    <div className="schedule">
                                        {snaps.map((s) => (
                                            <div key={s.id} className="split snapshot">
                                                <div>
                                                    <b>{s.name}</b>
                                                    <p>
                                                        Gen {s.generation} · Step {s.step}
                                                    </p>
                                                </div>
                                                {live && (
                                                    <button
                                                        className="icon-btn"
                                                        title="Restore"
                                                        aria-label={'Restore ' + s.name}
                                                        onClick={() => {
                                                            setSource(s);
                                                            open('restore');
                                                        }}
                                                    >
                                                        <History />
                                                    </button>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </section>
                            <section className="panel stack tight">
                                <h2>Generation {selection}</h2>
                                <p>
                                    {state.origin === 'restore'
                                        ? 'Restored from ' +
                                          (snaps.find((s) => s.id === state.snapshot_id)?.name ?? state.snapshot_id)
                                        : state.origin === 'reset'
                                          ? 'Reset to starting state'
                                          : 'Original state'}
                                </p>
                                <button
                                    className="menu-btn"
                                    disabled={busy}
                                    onClick={() => {
                                        setReport(undefined);
                                        open('verify');
                                        void run(async () =>
                                            setReport(await api<Verification>(history + '/verifications', {})),
                                        );
                                    }}
                                >
                                    <ShieldCheck />
                                    Verify replay
                                </button>
                                <button className="menu-btn" onClick={() => open('definition')}>
                                    <History />
                                    Starting definition
                                </button>
                                <Link className="menu-btn" href={'/worlds/create?copy=' + world.id}>
                                    <GitFork />
                                    Duplicate setup
                                </Link>
                                <button className="menu-btn" onClick={() => open('save')}>
                                    <Save />
                                    Save world to library
                                </button>
                                {live && (
                                    <button className="menu-btn danger-text" onClick={() => open('reset')}>
                                        <RefreshCcw />
                                        Reset world
                                    </button>
                                )}
                            </section>
                        </aside>
                    </div>
                    {modal === 'definition' && (
                        <Dialog title="Starting definition" close={close} wide>
                            <Code data={world.config} />
                        </Dialog>
                    )}
                    {modal === 'verify' && (
                        <Dialog title="Replay verification" close={close}>
                            <Alert error={error} />
                            {report ? (
                                <>
                                    <h3>
                                        {report.matched
                                            ? 'Replay matched through step ' + report.through_step
                                            : 'First difference at step ' +
                                              report.first_difference?.step +
                                              ' · ' +
                                              report.first_difference?.field}
                                    </h3>
                                    <Code data={report} />
                                </>
                            ) : busy ? (
                                <p>Replaying recorded commands…</p>
                            ) : null}
                        </Dialog>
                    )}
                    {modal === 'connect' && <Connection path={path} state={state} close={close} refresh={refresh} />}
                    {modal === 'clock' && (
                        <Dialog title="Advance clock" close={close}>
                            <label>
                                Duration (ms)
                                <input
                                    type="number"
                                    min="1"
                                    max="86400000"
                                    value={ms}
                                    onChange={(e) => setMs(Number(e.target.value))}
                                />
                            </label>
                            <Alert error={error} />
                            <button
                                className="btn primary"
                                disabled={busy || ms < 1 || ms > 86400000}
                                onClick={() => void advance(ms)}
                            >
                                Advance time
                            </button>
                        </Dialog>
                    )}
                    {modal === 'snapshot' && (
                        <Dialog title="Take snapshot" close={close}>
                            <label>
                                Snapshot name
                                <input
                                    placeholder="before-payment"
                                    value={name}
                                    maxLength={100}
                                    onChange={(e) => setName(e.target.value)}
                                />
                            </label>
                            <p>The server saves the latest committed step when it takes the snapshot.</p>
                            <Alert error={error} />
                            <button
                                className="btn primary"
                                disabled={busy || !name.trim()}
                                onClick={() =>
                                    void run(async () => {
                                        await mutate('snapshots', { name }, 'Snapshot saved.');
                                        setName('');
                                    })
                                }
                            >
                                Save snapshot
                            </button>
                        </Dialog>
                    )}
                    {(modal === 'restore' || reset) && (
                        <Dialog title={reset ? 'Reset world?' : 'Restore ' + source?.name + '?'} close={close}>
                            <p>
                                {reset
                                    ? 'Return to the original configuration.'
                                    : 'Start from generation ' +
                                      source?.generation +
                                      ', step ' +
                                      source?.step +
                                      '.'}{' '}
                                This starts generation {selection + 1} and revokes every current agent token. Issue new
                                credentials to reconnect. Previous history stays readable.
                            </p>
                            <Alert error={error} />
                            <div className="actions">
                                <button className="btn" onClick={close}>
                                    Cancel
                                </button>
                                <button className="btn danger" disabled={busy} onClick={() => void changed()}>
                                    <RotateCcw />
                                    {reset ? 'Reset world' : 'Restore snapshot'}
                                </button>
                            </div>
                        </Dialog>
                    )}
                    {modal === 'scenario' && (
                        <Dialog title="Install scenario" close={close} wide>
                            <p>
                                Start with the remaining events and unused fault. Installing replaces the current script
                                and starts offsets now. Reviews and follow-up jobs stay scheduled.
                            </p>
                            <button className="text-action" onClick={() => setScript(scenario(world.config))}>
                                Load original scenario
                            </button>
                            <ScenarioEditor
                                config={state.product ? { ...world.config, product: state.product.data } : world.config}
                                value={script}
                                change={setScript}
                            />
                            <Alert error={error} />
                            <div className="actions">
                                <button className="btn" onClick={() => open('saveScenario')}>
                                    Save scenario
                                </button>
                                <button
                                    className="btn primary"
                                    disabled={busy}
                                    onClick={() =>
                                        void run(() => mutate('scenarios', { scenario: script }, 'Scenario installed.'))
                                    }
                                >
                                    Install scenario
                                </button>
                            </div>
                        </Dialog>
                    )}
                    {(modal === 'save' || modal === 'saveScenario') && (
                        <SaveDesign
                            config={modal === 'save' ? world.config : { ...world.config, script }}
                            close={close}
                            kind={modal === 'save' ? 'world' : 'scenario'}
                        />
                    )}
                </>
            )}
        </Shell>
    );
}
