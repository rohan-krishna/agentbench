import { useState } from 'react';
import type { Config, Scenario, WorldPage } from '../types/worlds';

export const pretty = (value: unknown) => JSON.stringify(value, null, 2);
export const label = (s: string) => s.replaceAll('_', ' ');
export const message = (e: unknown) => (e instanceof Error ? e.message : 'Unable to reach the local server.');
export const money = (paise: number) =>
    new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    }).format(paise / 100);
export const date = (s: string) =>
    s
        .replace('T', ' ')
        .replace(/(\.\d{3})\d+Z$/, '$1Z')
        .replace(/(\.000)?Z$/, ' UTC');
export const bank: Config = {
    name: 'Retail bank',
    template: 'banking.v1',
    seed: 42,
    account_count: 2,
    approval_threshold_paise: 100000,
    start_at: '2026-01-01T09:00:00Z',
    scenario: 'normal',
};
export const normal: Scenario = { version: 1, review_policy: 'allow', fault: null, events: [] };
export function scenario(config: Config): Scenario {
    if (config.script) return config.script;
    if (config.scenario === 'review_race')
        return {
            ...normal,
            events: [
                { kind: 'freeze', after_ms: 60000, account_id: 'acct_001' },
                { kind: 'unfreeze', after_ms: 120000, account_id: 'acct_001' },
            ],
        };
    return { ...normal, fault: config.scenario && config.scenario !== 'normal' ? config.scenario : null };
}

export async function api<T>(
    path: string,
    body?: unknown,
    method = body === undefined ? 'GET' : 'POST',
    signal?: AbortSignal,
): Promise<T> {
    const csrf =
        document.cookie
            .split('; ')
            .find((v) => v.startsWith('XSRF-TOKEN='))
            ?.slice(11) ?? '';
    const response = await fetch('/console' + path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-XSRF-TOKEN': decodeURIComponent(csrf),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if ([401, 419, 403].includes(response.status) || response.redirected)
        throw new Error('Your session expired. Sign in again.');
    if (response.status === 204) return undefined as T;
    const data = (await response.json()) as { error?: { message: string; code: string } };
    if (!response.ok) throw new Error(data.error?.message ?? 'The server could not complete the request.');
    return data as T;
}
export async function allWorlds() {
    let page = await api<WorldPage>('/worlds?limit=100');
    const all = page.worlds;
    while (page.next_cursor) {
        page = await api<WorldPage>('/worlds?limit=100&cursor=' + page.next_cursor);
        all.push(...page.worlds);
    }
    return all;
}
export function useTask() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    async function run(task: () => Promise<void>) {
        if (busy) return;
        setBusy(true);
        setError('');
        try {
            await task();
        } catch (e) {
            setError(message(e));
        } finally {
            setBusy(false);
        }
    }
    return { busy, error, setError, run };
}
