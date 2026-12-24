import { Link, router } from '@inertiajs/react';
import { useState, useEffect } from 'react';
import {
    ArrowUpRight,
    BookmarkPlus,
    Boxes,
    GitFork,
    Globe2,
    LockKeyhole,
    Plus,
    Route,
    Store,
    Trash2,
} from 'lucide-react';
import { Alert, Code, CopyButton, Dialog, Empty, SearchBox, Shell, Tabs } from '../../components/Console';
import { WorldArt } from '../../components/WorldArt';
import { api, allWorlds, useTask, message } from '../../components/api';
import type { CatalogPage, Entry, Listing, World } from '../../types/worlds';

export default function Catalog({
    initial,
    library,
    selected,
}: {
    initial: CatalogPage;
    library: boolean;
    selected: Listing | null;
}) {
    const page = library ? 'Library' : 'Marketplace';
    const [entries, setEntries] = useState(initial.items);
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('');
    const [tab, setTab] = useState('All');
    const [entry, setEntry] = useState<Listing | null>(selected);
    const { busy, error, run, setError } = useTask();
    useEffect(() => {
        let active = true;
        const more = async () => {
            let cursor = initial.next_cursor;
            const items = [...initial.items];
            while (cursor && active) {
                const next = await api<CatalogPage>(
                    (library ? '/library' : '/marketplace') + '?cursor=' + cursor + '&limit=100',
                );
                items.push(...next.items);
                cursor = next.next_cursor;
            }
            if (active) setEntries(items);
        };
        void more().catch((e) => setError(message(e)));
        return () => {
            active = false;
        };
    }, [initial, library, setError]);
    const matches = entries.filter(
        (item) =>
            (tab === 'All' || item.kind === (tab === 'Worlds' ? 'world' : 'scenario')) &&
            (!category || item.category === category) &&
            [item.title, item.category, item.template, item.description]
                .join(' ')
                .toLowerCase()
                .includes(search.toLowerCase()),
    );
    const close = () => {
        setEntry(null);
        if (selected) router.visit(library ? '/library' : '/marketplace', { replace: true });
    };
    return (
        <Shell title={page} page={page}>
            <div className="page-head">
                <div>
                    <h1>{page}</h1>
                    <p>
                        {library
                            ? 'Private designs, saved copies and your published listings.'
                            : 'Discover worlds and scenarios shared by operators on this server.'}
                    </p>
                </div>
                <div className="row">
                    {library ? (
                        <>
                            <Link className="btn" href="/worlds/create?scenario=1">
                                <Plus />
                                New scenario
                            </Link>
                            <Link className="btn primary" href="/worlds/create">
                                <Plus />
                                New world
                            </Link>
                        </>
                    ) : (
                        <Link href="/library" className="btn primary">
                            <Store />
                            Manage listings
                        </Link>
                    )}
                </div>
            </div>
            <div className="catalog-controls">
                <Tabs items={['All', 'Worlds', 'Scenarios']} selected={tab} change={setTab} />
                <div className="toolbar">
                    <SearchBox text={search} onChange={setSearch} placeholder="Search designs" />
                    <select value={category} aria-label="Category" onChange={(e) => setCategory(e.target.value)}>
                        <option value="">All categories</option>
                        {[...new Set(entries.map((t) => t.category))].sort().map((c) => (
                            <option key={c}>{c}</option>
                        ))}
                    </select>
                </div>
            </div>
            <Alert error={error} />
            {!matches.length ? (
                <Empty title={entries.length ? 'No matching designs' : 'Your library is empty'}>
                    {entries.length ? (
                        <button
                            className="text-action"
                            onClick={() => {
                                setTab('All');
                                setCategory('');
                                setSearch('');
                            }}
                        >
                            Clear filters
                        </button>
                    ) : (
                        <>
                            <p>Save a starting configuration or copy a design to make it your own.</p>
                            <Link className="btn" href="/marketplace">
                                Explore marketplace
                                <ArrowUpRight />
                            </Link>
                        </>
                    )}
                </Empty>
            ) : (
                <div className="gallery">
                    {matches.map((item) => (
                        <button
                            key={item.id}
                            className="card"
                            disabled={busy}
                            onClick={() =>
                                void run(async () => setEntry(await api<Listing>('/marketplace/' + item.id)))
                            }
                        >
                            <div className="cover">
                                <WorldArt name={item.starter ? item.id : item.category + ' ' + item.title} />
                                <span className="kind">
                                    {item.kind === 'world' ? <Boxes /> : <Route />}
                                    {item.kind === 'world' ? 'World' : 'Scenario'}
                                </span>
                            </div>
                            <div className="card-text">
                                <div className="split">
                                    <h2>{item.title}</h2>
                                    <ArrowUpRight />
                                </div>
                                <p>{item.description}</p>
                                <div className="card-foot">
                                    <span>{item.category}</span>
                                    <span>
                                        {item.starter ? (
                                            'AgentBench'
                                        ) : library ? (
                                            item.published ? (
                                                <>
                                                    <Globe2 />
                                                    Published
                                                </>
                                            ) : (
                                                <>
                                                    <LockKeyhole />
                                                    Private
                                                </>
                                            )
                                        ) : (
                                            <>
                                                <GitFork />
                                                {item.copies} {item.copies === 1 ? 'copy' : 'copies'}
                                            </>
                                        )}
                                    </span>
                                </div>
                            </div>
                        </button>
                    ))}
                </div>
            )}
            {entry && <ListingDetail item={entry} close={close} />}
        </Shell>
    );
}

function ListingDetail({ item, close }: { item: Listing; close: () => void }) {
    const [confirm, setConfirm] = useState('');
    const [worlds, setWorlds] = useState<World[]>([]);
    const [target, setTarget] = useState('');
    const { busy, error, run } = useTask();
    const world = item.kind === 'world';
    const link = '/marketplace/' + item.id;
    const path = '/library/' + item.id;
    const action = async () => {
        if (confirm === 'Install scenario') {
            const current = worlds.find((w) => w.id === target)!;
            await api('/worlds/' + target + '/scenarios', {
                generation: current.generation,
                scenario: item.definition,
            });
            router.visit('/worlds/' + target);
        } else if (confirm === 'Delete') {
            await api(path, undefined, 'DELETE');
            router.visit('/library');
        } else {
            await api(path + '/publication', {}, item.published ? 'DELETE' : 'POST');
            router.visit('/library');
        }
    };
    return (
        <Dialog title={item.title} close={close} wide>
            <div className="row">
                <span className="tag">{item.category}</span>
                <code>{item.template}</code>
                <span className="muted">
                    {item.starter ? 'AgentBench starter' : item.published ? 'Published on this server' : 'Private'}
                </span>
            </div>
            <p>{item.description}</p>
            {item.package && (
                <div className="inset stack">
                    <strong>Package v{item.package.version}</strong>
                    <p>
                        {item.package.routes} routes · {item.package.scenarios} scenarios · {item.package.assertions}{' '}
                        outcome checks
                    </p>
                    <code style={{ overflowWrap: 'anywhere' }}>SHA-256 {item.package.fingerprint}</code>
                </div>
            )}
            <details open={!!confirm && confirm === 'Publish'}>
                <summary>{world ? 'Starting configuration' : 'Scenario definition'}</summary>
                <Code data={item.definition} />
                <CopyButton value={JSON.stringify(item.definition, null, 2)} text="Copy JSON" />
            </details>
            {confirm ? (
                <div className="inset stack">
                    {confirm === 'Install scenario' ? (
                        <>
                            <label>
                                Target world
                                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                                    <option value="">Select a compatible world</option>
                                    {worlds.map((w) => (
                                        <option key={w.id} value={w.id}>
                                            {w.name} · Gen {w.generation}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <p>
                                {worlds.length
                                    ? 'Replaces remaining scripted events, reviewer policy and unused faults. Scheduled reviews and follow-up jobs are preserved. Action names and inputs must match.'
                                    : 'No worlds use this template yet. Create a compatible world first.'}
                            </p>
                        </>
                    ) : (
                        <p>
                            {confirm === 'Publish'
                                ? 'Everyone with an operator account on this server can inspect and copy the definition above. Check for private data or credentials before publishing.'
                                : confirm === 'Unpublish'
                                  ? 'Remove this listing from the marketplace? Existing copies remain independent.'
                                  : 'Delete this private design? Worlds already created from it keep their data.'}
                        </p>
                    )}
                    <div className="actions">
                        <button className="btn" onClick={() => setConfirm('')}>
                            Cancel
                        </button>
                        <button
                            disabled={busy || (confirm === 'Install scenario' && !target)}
                            className={'btn ' + (confirm === 'Delete' ? 'danger' : 'primary')}
                            onClick={() => void run(action)}
                        >
                            {confirm}
                        </button>
                    </div>
                </div>
            ) : (
                <>
                    <div className="row">
                        {(world || item.template === 'banking.v1') && (
                            <Link className="btn primary" href={'/worlds/create?from=' + item.id}>
                                <Boxes />
                                {world ? 'Use world' : 'New world with scenario'}
                            </Link>
                        )}
                        {!world && (
                            <button
                                className="btn"
                                disabled={busy}
                                onClick={() =>
                                    void run(async () => {
                                        setWorlds((await allWorlds()).filter((w) => w.template === item.template));
                                        setConfirm('Install scenario');
                                    })
                                }
                            >
                                Install in world
                            </button>
                        )}
                        {!item.mine && (
                            <button
                                className="btn"
                                disabled={busy}
                                onClick={() =>
                                    void run(async () => {
                                        const copy = await api<Entry>(link + '/copies', {});
                                        router.visit('/marketplace/' + copy.id);
                                    })
                                }
                            >
                                <BookmarkPlus />
                                Save a copy
                            </button>
                        )}
                        {item.published && (
                            <CopyButton
                                text="Copy link"
                                value={typeof window === 'undefined' ? '' : location.origin + link}
                            />
                        )}
                    </div>
                    {item.mine && (
                        <div className="split divider">
                            <button
                                className="btn"
                                onClick={() => setConfirm(item.published ? 'Unpublish' : 'Publish')}
                            >
                                <Globe2 />
                                {item.published ? 'Unpublish' : 'Publish to marketplace'}
                            </button>
                            {!item.published && (
                                <button className="text-action danger-text" onClick={() => setConfirm('Delete')}>
                                    <Trash2 />
                                    Delete
                                </button>
                            )}
                        </div>
                    )}
                </>
            )}
            <Alert error={error} />
        </Dialog>
    );
}
