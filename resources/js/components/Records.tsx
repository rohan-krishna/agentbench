import { useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronDown, History } from 'lucide-react';
import { Code, Dialog, Empty, Alert, Tabs } from './Console';
import { date, money, label, api, useTask } from './api';
import type { State, Exchange, Posting, WorldEvent } from '../types/worlds';

function EventDetail({ event, start }: { event: WorldEvent; start: string }) {
    switch (event.kind) {
        case 'record_changed': {
            const changed = Object.entries(event.after).filter(([key, value]) => event.before?.[key] !== value);
            return (
                <div className="stack tight">
                    <div className="split">
                        <h3>
                            {event.collection} · {event.record_id}
                        </h3>
                        <span className="muted">
                            {event.actor} · {label(event.action)}
                        </span>
                    </div>
                    {changed.length ? (
                        <div className="table-wrap">
                            <table aria-label={'Changes to ' + event.record_id}>
                                <thead>
                                    <tr>
                                        <th>Field</th>
                                        <th>Before</th>
                                        <th>After</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {changed.map(([name, value]) => (
                                        <tr key={name}>
                                            <td>{label(name)}</td>
                                            <td>{event.before ? JSON.stringify(event.before[name]) : 'New record'}</td>
                                            <td className="positive">{JSON.stringify(value)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <p>No field values changed.</p>
                    )}
                </div>
            );
        }
        case 'action_scheduled':
            return (
                <p>
                    {event.actor} will run {label(event.invocation.action)} on {event.invocation.record_id} at{' '}
                    {date(new Date(Date.parse(start) + event.due_ms).toISOString())}.
                </p>
            );
        case 'actor_refused':
            return (
                <p>
                    {event.actor} could not run {label(event.invocation.action)} on {event.invocation.record_id} ·{' '}
                    {label(event.reason)}
                </p>
            );
        case 'customer_refused':
            return <p>Customer transfer declined · {label(event.reason)}</p>;
        case 'account_status_changed':
            return (
                <p>
                    {event.account_id} became {event.status} at {date(event.at)}.
                </p>
            );
        case 'review_decided':
            return (
                <p>
                    Review of {event.transfer.id} · {label(event.transfer.status)}
                    {event.transfer.reason && ' · ' + label(event.transfer.reason)}
                </p>
            );
        case 'transfer_created':
            return event.actor === 'customer' ? (
                <p>
                    Customer created {event.transfer.id} for {money(event.transfer.amount_paise)}.
                </p>
            ) : null;
        case 'fault_set':
            return <p>{event.fault ? 'Armed ' + label(event.fault) : 'Cleared the unused fault'}.</p>;
        default:
            return null;
    }
}

function Disclosure({ heading, children, className }: { heading: ReactNode; children: ReactNode; className?: string }) {
    const [open, setOpen] = useState(false);
    return (
        <details className={className} onToggle={(e) => setOpen(e.currentTarget.open)}>
            <summary>{heading}</summary>
            {open && children}
        </details>
    );
}

function Ledger({ rows }: { rows: Posting[] }) {
    return (
        <div className="table-wrap">
            <table>
                <thead>
                    <tr>
                        <th>Entry</th>
                        <th>Account</th>
                        <th>Transfer</th>
                        <th>Posted (UTC)</th>
                        <th>Amount</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.id}>
                            <td>{row.id}</td>
                            <td>{row.account_id}</td>
                            <td>{row.transfer_id}</td>
                            <td>{row.posted_at.slice(11, -1)}</td>
                            <td className={row.delta_paise > 0 ? 'positive' : 'negative'}>
                                {row.delta_paise > 0 ? '+' : ''}
                                {money(row.delta_paise)}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
export function Records({ state }: { state: State }) {
    const product = state.product?.data;
    const items = product ? Object.keys(product.collections) : ['Accounts', 'Transfers', 'Ledger'];
    const [tab, setTab] = useState(items[0]);
    const records = product?.collections[tab];
    const transfers = Object.values(state.transfers).reverse();
    return (
        <section className="panel records">
            <Tabs items={items} selected={tab} change={setTab} />
            {records ? (
                <div className="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>Record</th>
                                {Object.keys(Object.values(records)[0]).map((k) => (
                                    <th key={k}>{label(k)}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {Object.entries(records).map(([key, fields]) => (
                                <tr key={key}>
                                    <td>{key}</td>
                                    {Object.keys(Object.values(records)[0]).map((name) => (
                                        <td key={name}>{String(fields[name]) || '—'}</td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : tab === 'Accounts' ? (
                <div className="table-wrap">
                    <table className="account-table">
                        <thead>
                            <tr>
                                <th>Customer</th>
                                <th>Account</th>
                                <th>Status</th>
                                <th>Opening</th>
                                <th>Balance</th>
                            </tr>
                        </thead>
                        <tbody>
                            {Object.values(state.accounts).map((a) => (
                                <tr key={a.id}>
                                    <td>
                                        <strong>{state.customers[a.customer_id].name}</strong>
                                    </td>
                                    <td>{a.id}</td>
                                    <td>
                                        <span className={'status ' + a.status}>{a.status}</span>
                                    </td>
                                    <td>{money(a.opening_balance_paise)}</td>
                                    <td>
                                        <strong>{money(a.balance_paise)}</strong>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : tab === 'Transfers' ? (
                transfers.length ? (
                    <div className="table-wrap">
                        <table>
                            <thead>
                                <tr>
                                    <th>Transfer</th>
                                    <th>From → To</th>
                                    <th>Created (UTC)</th>
                                    <th>Status</th>
                                    <th>Amount</th>
                                </tr>
                            </thead>
                            <tbody>
                                {transfers.map((t) => (
                                    <tr key={t.id}>
                                        <td>{t.id}</td>
                                        <td>
                                            {t.from} → {t.to}
                                        </td>
                                        <td>{t.created_at.slice(11, -1)}</td>
                                        <td>
                                            <span className={'status ' + t.status}>{label(t.status)}</span>
                                            {t.reason && <div>{label(t.reason)}</div>}
                                            {t.decided_at && <div>{date(t.decided_at)}</div>}
                                        </td>
                                        <td>{money(t.amount_paise)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <Empty title="No transfers yet" />
                )
            ) : state.ledger.length ? (
                <Ledger rows={state.ledger} />
            ) : (
                <Empty title="No ledger entries yet" />
            )}
        </section>
    );
}
export function Timeline({
    rows,
    path,
    start,
    more,
}: {
    rows: Exchange[];
    path: string;
    start: string;
    more: () => void;
}) {
    const [past, setPast] = useState<State>();
    const { busy, run, error } = useTask();
    return (
        <section className="panel timeline">
            <div className="split panel-heading">
                <h2>Exchange timeline</h2>
                <span className="muted">{rows.length} shown</span>
            </div>
            {!rows.length ? (
                <Empty title="No exchanges yet">
                    <p>Connect an agent or advance the clock to record the first step.</p>
                </Empty>
            ) : (
                rows.map((row) => {
                    const postings = row.events.flatMap((e) => (e.kind === 'ledger_posted' ? [e.posting] : []));
                    const timeout = row.reply.status === 504;
                    const operation = row.command.request
                        ? row.command.request.method + ' ' + row.command.request.service + row.command.request.path
                        : (row.command.invocation?.action ?? row.command.query?.kind ?? row.command.operation);
                    return (
                        <Disclosure
                            className="exchange"
                            key={row.step}
                            heading={
                                <>
                                    <span className="step">#{row.step}</span>
                                    <time>
                                        {new Date(Date.parse(start) + row.after_ms).toISOString().slice(11, 23)}
                                    </time>
                                    <span className="actor">{row.actor}</span>
                                    <span className="operation">
                                        {label(operation)}
                                        {row.reply.body?.replayed && <small> · replayed</small>}
                                    </span>
                                    <span className={'http ' + (row.reply.status >= 400 ? 'failed' : '')}>
                                        {row.reply.status}
                                    </span>
                                    <ChevronDown />
                                </>
                            }
                        >
                            <div className="exchange-body stack tight">
                                {timeout && (
                                    <div className="split">
                                        <strong className="negative">Agent received 504</strong>
                                        <strong className="positive">
                                            <CheckCircle2 />
                                            {postings.length === 2 ? 'Ledger committed' : 'Changes committed'}
                                        </strong>
                                    </div>
                                )}
                                {row.reply.status === 503 && (
                                    <div className="split">
                                        <strong className="negative">Agent received 503</strong>
                                        <strong>No business changes</strong>
                                    </div>
                                )}
                                {row.events.slice(0, 50).map((event, i) => (
                                    <EventDetail key={i} event={event} start={start} />
                                ))}
                                {row.events.length > 50 && (
                                    <p>Showing the first 50 events. Expand domain events for the complete sequence.</p>
                                )}
                                {postings.length > 0 && <Ledger rows={postings} />}
                                <div className="exchange-data">
                                    <div>
                                        <h3>Request</h3>
                                        <Code data={row.command} />
                                    </div>
                                    <div>
                                        <h3>Visible response</h3>
                                        <Code data={row.reply} />
                                    </div>
                                </div>
                                <Disclosure heading={<>Domain events · {row.events.length}</>}>
                                    <Code data={row.events} />
                                </Disclosure>
                                <div className="row">
                                    <button
                                        className="btn small"
                                        disabled={busy}
                                        onClick={() =>
                                            void run(async () =>
                                                setPast(await api<State>(path + '/state?at_step=' + row.step)),
                                            )
                                        }
                                    >
                                        <History />
                                        State after step {row.step}
                                    </button>
                                    <code title={row.digest}>{row.digest.slice(0, 12)}…</code>
                                </div>
                            </div>
                        </Disclosure>
                    );
                })
            )}
            <Alert error={error} />
            {rows.length > 0 && rows[rows.length - 1].step > 1 && (
                <div className="panel-heading">
                    <button className="btn small" onClick={more}>
                        Load earlier exchanges
                    </button>
                </div>
            )}
            {past && (
                <Dialog title={'Read-only state · Step ' + past.step} close={() => setPast(undefined)} wide>
                    <p>
                        {date(past.virtual_time)} · Generation {past.generation}
                    </p>
                    <Records state={past} />
                    <Disclosure heading="Full state JSON">
                        <Code data={past} />
                    </Disclosure>
                </Dialog>
            )}
        </section>
    );
}
