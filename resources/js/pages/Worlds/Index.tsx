import { Link } from '@inertiajs/react';
import { ArrowRight, Plus, ChevronRight, SearchX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Shell, NewWorld, SearchBox, Alert, Empty } from '../../components/Console';
import { WorldArt } from '../../components/WorldArt';
import { allWorlds, date, message } from '../../components/api';
import type { WorldPage } from '../../types/worlds';

export default function Index({ initial }: { initial: WorldPage }) {
    const [worlds, setWorlds] = useState(initial.worlds);
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState('All templates');
    const [error, setError] = useState('');
    useEffect(() => {
        let active = true;
        async function refresh() {
            if (document.hidden) return;
            try {
                const rows = await allWorlds();
                if (active) {
                    setWorlds(rows);
                    setError('');
                }
            } catch (e) {
                if (active) setError(message(e));
            }
        }
        if (initial.next_cursor) void refresh();
        const timer = setInterval(() => void refresh(), 6000);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            active = false;
            clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [initial.next_cursor]);
    const rows = worlds
        .filter(
            (w) =>
                (filter === 'All templates' || filter === w.template) &&
                [w.name, w.template, w.id].join(' ').toLowerCase().includes(search.toLowerCase()),
        )
        .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    return (
        <Shell title="Worlds">
            <div className="page-head">
                <div>
                    <h1>Worlds</h1>
                    <p>Private simulations for testing how agents read and change records.</p>
                </div>
                <NewWorld />
            </div>
            <Alert error={error} />
            {!worlds.length ? (
                <div className="panel welcome-world">
                    <WorldArt name="bank" />
                    <div className="stack">
                        <div className="eyebrow">First simulation</div>
                        <h2>Did the transfer go through?</h2>
                        <p>
                            Start a bank where the first payment commits but returns a timeout. Inspect the ledger and
                            see how your agent handles the retry.
                        </p>
                        <div className="row">
                            <Link href="/worlds/create?from=timeout" className="btn primary">
                                <Plus />
                                Set up timeout demo
                            </Link>
                            <Link href="/marketplace" className="btn">
                                Browse marketplace
                                <ArrowRight />
                            </Link>
                        </div>
                    </div>
                </div>
            ) : (
                <>
                    <div className="toolbar">
                        <SearchBox text={search} onChange={setSearch} placeholder="Search worlds" />
                        <select
                            aria-label="Filter by template"
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                        >
                            <option>All templates</option>
                            <option>banking.v1</option>
                            <option>product.v1</option>
                        </select>
                    </div>
                    {rows.length ? (
                        <div className="world-list panel">
                            <div className="world-row heading">
                                <span>World</span>
                                <span>Generation</span>
                                <span>Steps</span>
                                <span>Virtual time</span>
                                <span>Last activity</span>
                            </div>
                            {rows.map((w) => (
                                <Link className="world-row" key={w.id} href={'/worlds/' + w.id}>
                                    <div className="identity">
                                        <WorldArt name={w.template === 'banking.v1' ? 'bank' : w.name} mini />
                                        <div>
                                            <h3>{w.name}</h3>
                                            <code>{w.template}</code>
                                        </div>
                                    </div>
                                    <span className="gen">
                                        <small>Gen </small>
                                        {w.generation}
                                    </span>
                                    <span className="steps">
                                        {w.step}
                                        <small> steps</small>
                                    </span>
                                    <span className="virtual">{date(w.virtual_time)}</span>
                                    <span className="recent">{date(w.updated_at)}</span>
                                    <ChevronRight />
                                </Link>
                            ))}
                        </div>
                    ) : (
                        <Empty title="No matching worlds">
                            <SearchX />
                            <button
                                className="text-action"
                                onClick={() => {
                                    setSearch('');
                                    setFilter('All templates');
                                }}
                            >
                                Clear filters
                            </button>
                        </Empty>
                    )}
                    <div className="list-foot">
                        <span>
                            {rows.length} {rows.length === 1 ? 'world' : 'worlds'}
                        </span>
                        <Link href="/marketplace">
                            Explore marketplace <ArrowRight />
                        </Link>
                    </div>
                </>
            )}
        </Shell>
    );
}
