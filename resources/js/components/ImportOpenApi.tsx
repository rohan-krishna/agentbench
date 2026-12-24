import { useState } from 'react';
import type { Config } from '../types/worlds';
import { Alert, Code, Dialog } from './Console';
import { api, useTask } from './api';
import { importOpenApi } from './openapi';

export function ImportOpenApi({ close, apply }: { close: () => void; apply: (config: Config) => void }) {
    const [source, setSource] = useState('');
    const [draft, setDraft] = useState<ReturnType<typeof importOpenApi>>();
    const [scenario, setScenario] = useState('Normal');
    const { run, busy, error, setError } = useTask();
    function edit(value: string) {
        setSource(value);
        setDraft(undefined);
        setError('');
        setScenario('Normal');
    }
    const config = draft && { ...draft.config, script: draft.scenarios[scenario] };
    return (
        <Dialog wide title="Import OpenAPI" close={close}>
            <div className="stack">
                <p>
                    Choose an OpenAPI 3.0 or 3.1 file up to 2 MB. Parsing stays in this browser. We ignore server URLs
                    and examples and never fetch references.
                </p>
                <label>
                    JSON or YAML file
                    <input
                        type="file"
                        accept=".json,.yaml,.yml"
                        disabled={busy}
                        onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file)
                                void run(async () => {
                                    edit('');
                                    if (file.size > 2000000) throw Error('Choose a spec under 2 MB.');
                                    edit(await file.text());
                                });
                        }}
                    />
                </label>
                {!draft ? (
                    <>
                        <label>
                            Or paste a specification
                            <textarea
                                value={source}
                                rows={8}
                                disabled={busy}
                                onChange={(e) => edit(e.target.value)}
                                placeholder="openapi: 3.1.0"
                            />
                        </label>
                        <button
                            className="btn primary"
                            disabled={busy || !source.trim()}
                            onClick={() => void run(async () => setDraft(importOpenApi(source)))}
                        >
                            Generate world
                        </button>
                    </>
                ) : (
                    config && (
                        <>
                            <h3>{config.name}</h3>
                            <p>
                                Review inferred rules and mapped paths. The agent can use these paths under its
                                simulated service URL. Confirm business policies, fields and errors against a sanitized
                                trace.
                            </p>
                            <div className="inset">
                                {draft.mappings.map((m) => (
                                    <div key={m}>{m}</div>
                                ))}
                            </div>
                            {draft.notes.length > 0 && (
                                <ul>
                                    {draft.notes.map((n) => (
                                        <li key={n}>{n}</li>
                                    ))}
                                </ul>
                            )}
                            <label>
                                Starting scenario
                                <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
                                    {Object.keys(draft.scenarios).map((n) => (
                                        <option key={n}>{n}</option>
                                    ))}
                                </select>
                            </label>
                            <details>
                                <summary>Review generated data, rules and events</summary>
                                <Code data={config} />
                            </details>
                            <p>
                                Only the generated definition goes to AgentBench for validation. Check titles, names and
                                enum values for private data. This replaces your current draft.
                            </p>
                            <div className="actions">
                                <button className="btn" disabled={busy} onClick={() => edit(source)}>
                                    Edit source
                                </button>
                                <button
                                    className="btn primary"
                                    disabled={busy}
                                    onClick={() =>
                                        void run(async () => {
                                            await api('/worlds/previews', config);
                                            apply(config);
                                        })
                                    }
                                >
                                    Use generated world
                                </button>
                            </div>
                        </>
                    )
                )}
                <Alert error={error} />
            </div>
        </Dialog>
    );
}
