import { Head, Link } from '@inertiajs/react';
import { Boxes, Library, Store, LogOut, X, Copy, Check, Search, Plus, ArrowUpRight, TriangleAlert } from 'lucide-react';
import { useRef, useEffect, useState, type ReactNode } from 'react';
import '../../css/console.css';

export function Brand() {
    return (
        <Link href="/worlds" className="brand">
            <svg viewBox="0 0 32 32" aria-hidden="true" width="30" height="30">
                <path fill="#125c4e" d="m16 1 15 8-15 8L1 9zM1 12l13.5 7v12L1 24z" />
                <path fill="#28a87b" d="M31 12v12l-13.5 7V19z" />
                <path fill="white" d="m16 6 6 3.1-6 3.1-6-3.1z" />
            </svg>
            AgentBench
        </Link>
    );
}
export function Shell({ children, page = 'Worlds', title }: { children: ReactNode; page?: string; title: string }) {
    const nav = [
        ['Worlds', '/worlds', Boxes],
        ['Library', '/library', Library],
        ['Marketplace', '/marketplace', Store],
    ] as const;
    return (
        <div className="bench">
            <Head title={title + ' · AgentBench'} />
            <a className="skip" href="#workspace">
                Skip to workspace
            </a>
            <header className="mast">
                <div className="frame nav">
                    <Brand />
                    <nav>
                        {nav.map(([name, url, Icon]) => (
                            <Link href={url} key={name} aria-current={page === name ? 'page' : undefined}>
                                <Icon />
                                {name}
                            </Link>
                        ))}
                    </nav>
                    <div className="right">
                        <a className="api-link" href="/openapi.json" target="_blank" rel="noreferrer">
                            OpenAPI <ArrowUpRight />
                        </a>
                        <span className="local">
                            <i />
                            Local
                        </span>
                        <Link
                            className="icon-btn"
                            href="/logout"
                            method="post"
                            as="button"
                            title="Sign out"
                            aria-label="Sign out"
                        >
                            <LogOut />
                        </Link>
                    </div>
                </div>
            </header>
            <main className="frame work" id="workspace">
                {children}
            </main>
        </div>
    );
}
export function NewWorld() {
    return (
        <Link className="btn primary" href="/worlds/create">
            <Plus />
            New world
        </Link>
    );
}
export function SearchBox({
    text,
    onChange,
    placeholder,
}: {
    text: string;
    onChange: (t: string) => void;
    placeholder: string;
}) {
    return (
        <label className="search">
            <Search />
            <input
                type="search"
                aria-label={placeholder}
                value={text}
                onChange={(e) => onChange(e.target.value)}
                placeholder={placeholder}
            />
        </label>
    );
}
export function Dialog({
    title,
    children,
    close,
    wide = false,
}: {
    title: string;
    children: ReactNode;
    close: () => void;
    wide?: boolean;
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = ref.current!;
        dialog.showModal();
        return () => dialog.close();
    }, []);
    return (
        <dialog
            aria-label={title}
            className={wide ? 'wide' : ''}
            ref={ref}
            onCancel={(e) => {
                e.preventDefault();
                close();
            }}
        >
            <div className="dialog-head">
                <h2>{title}</h2>
                <button className="icon-btn" aria-label="Close" onClick={close}>
                    <X />
                </button>
            </div>
            <div className="dialog-body stack">{children}</div>
        </dialog>
    );
}
export function Alert({ error }: { error: string }) {
    if (!error) return null;
    return (
        <div className="alert" role="alert">
            <TriangleAlert />
            {error}
            {error.includes('session expired') && <Link href="/login">Sign in</Link>}
        </div>
    );
}
export function CopyButton({ value, text = 'Copy' }: { value: string; text?: string }) {
    const [state, setState] = useState('');
    return (
        <button
            className="btn small"
            type="button"
            onClick={() => {
                void navigator.clipboard
                    .writeText(value)
                    .then(() => setState('Copied'))
                    .catch(() => setState('Copy manually'));
                setTimeout(() => setState(''), 1800);
            }}
        >
            {state === 'Copied' ? <Check /> : <Copy />}
            {state || text}
        </button>
    );
}
export function Tabs({ items, selected, change }: { items: string[]; selected: string; change: (s: string) => void }) {
    return (
        <div className="tabs">
            {items.map((name) => (
                <button type="button" key={name} aria-pressed={name === selected} onClick={() => change(name)}>
                    {name}
                </button>
            ))}
        </div>
    );
}
export function Code({ data }: { data: unknown }) {
    return <pre className="code">{typeof data === 'string' ? data : JSON.stringify(data, null, 2)}</pre>;
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
    return (
        <div className="empty">
            <h3>{title}</h3>
            {children}
        </div>
    );
}
