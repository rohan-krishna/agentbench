import { router } from '@inertiajs/react';
import { useState } from 'react';
import type { Config, Listing } from '../types/worlds';
import { Alert, Code, Dialog } from './Console';
import { api, scenario, useTask } from './api';

export function SaveDesign({
    config,
    close,
    kind = 'world',
}: {
    config: Config;
    close: () => void;
    kind?: 'world' | 'scenario';
}) {
    const [title, setTitle] = useState(
        kind === 'world' ? config.name.slice(0, 80) : config.name.slice(0, 71) + ' scenario',
    );
    const [description, setDescription] = useState('');
    const [category, setCategory] = useState(config.product ? 'Product' : 'Banking');
    const { run, error, busy } = useTask();
    return (
        <Dialog title={'Save ' + kind + ' to library'} close={close}>
            <p>
                {kind === 'world'
                    ? 'Save the initial records, rules and scenario. Live history and credentials stay in the world.'
                    : 'Save only the scenario settings and events. Starting records and live history stay private.'}
            </p>
            <div className="fields">
                <label>
                    Title
                    <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <label>
                    Category
                    <input value={category} maxLength={40} onChange={(e) => setCategory(e.target.value)} />
                </label>
            </div>
            <label>
                Description
                <textarea
                    rows={3}
                    value={description}
                    maxLength={480}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="What should another builder try?"
                />
            </label>
            <details>
                <summary>Review saved definition</summary>
                <Code data={kind === 'world' ? config : scenario(config)} />
            </details>
            <Alert error={error} />
            <div className="actions">
                <button className="btn" onClick={close}>
                    Cancel
                </button>
                <button
                    className="btn primary"
                    disabled={busy || !description.trim() || !category.trim() || !title.trim()}
                    onClick={() =>
                        void run(async () => {
                            const entry = await api<Listing>('/library', {
                                config,
                                kind,
                                title,
                                description,
                                category,
                            });
                            router.visit('/marketplace/' + entry.id);
                        })
                    }
                >
                    Save privately
                </button>
            </div>
        </Dialog>
    );
}
