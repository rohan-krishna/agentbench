export type Scalar = string | number | boolean;
export type Fields = Record<string, Scalar>;
export type FieldType = 'string' | 'integer' | 'boolean';
export type Rule = {
    collection: string;
    description: string;
    inputs?: Record<string, FieldType>;
    actor_only?: boolean;
    create?: boolean;
    guards?: unknown[];
    changes?: unknown[];
    follow_up?: { after_ms: number; actor: string; action: string; inputs?: Fields }[];
};
export type Binding = {
    integer_id?: boolean;
    parents?: Record<string, string>;
    pagination?: { total: string; next_cursor: string };
    wire_types?: Record<string, string>;
    service: string;
    path: string;
    method: string;
    status: number;
    collection: string;
    action?: string | null;
    list: boolean;
    envelope?: string | null;
    output: Record<string, string>;
    input: Record<string, string>;
    required: string[];
    defaults: Fields;
    constraints: Record<string, unknown>;
};
export type Assertion = { collection: string; id: string; field: string; equals: Scalar };
export type Twin = {
    fixtures?: Array<{
        method: string;
        service: string;
        path: string;
        body: unknown;
        query?: Record<string, string>;
        ignore?: string[];
        reply: { status: number; body: unknown };
    }>;
    version: string;
    routes: Binding[];
    scenarios: Record<string, Scenario>;
    assertions: Assertion[];
};
export type Product = {
    twin?: Twin;
    collections: Record<string, Record<string, Fields>>;
    actions: Record<string, Rule>;
};
export type Fault = 'timeout_after_commit' | 'unavailable_before_commit' | null;
export type Preset = NonNullable<Fault> | 'normal' | 'review_race';
export type Invocation = { action: string; record_id: string; inputs?: Fields };
export type Script = { after_ms: number } & (
    | { kind: 'freeze' | 'unfreeze'; account_id: string }
    | { kind: 'customer_transfer'; from: string; to: string; amount_paise: number }
    | { kind: 'run_action'; actor: string; invocation: Invocation }
    | { kind: 'set_fault'; fault: Fault }
);
export type Scenario = { version: 1; review_policy: 'allow' | 'deny'; fault: Fault; events: Script[] };
type PendingAction =
    | { kind: 'freeze' | 'unfreeze'; account_id: string }
    | { kind: 'customer_transfer'; payment: { from: string; to: string; amount_paise: number } }
    | { kind: 'run_action'; actor: string; invocation: Invocation }
    | { kind: 'follow_up'; actor: string; invocation: Invocation }
    | { kind: 'review'; transfer_id: string }
    | { kind: 'set_fault'; fault: Fault };
export type Config = {
    name: string;
    template: 'banking.v1' | 'product.v1';
    seed?: number;
    account_count?: number;
    approval_threshold_paise?: number;
    start_at?: string;
    scenario?: Preset;
    script?: Scenario | null;
    product?: Product;
};
export type World = {
    id: string;
    name: string;
    template: Config['template'];
    generation: number;
    step: number;
    virtual_time: string;
    updated_at: string;
    pending: number;
    accounts: number;
    transfers: number;
};
export type Detail = World & { config: Config };
export type Entry = {
    id: string;
    title: string;
    description: string;
    category: string;
    kind: 'world' | 'scenario';
    starter: boolean;
    published: boolean;
    mine: boolean;
    template: Config['template'];
    package?: { version: string; routes: number; scenarios: number; assertions: number; fingerprint: string };
    copies?: number;
    source_id?: string;
};
export type Listing = Entry & { definition: Config | Scenario };
export type WorldPage = { worlds: World[]; next_cursor: number | null };
export type CatalogPage = { items: Entry[]; next_cursor: number | null };
export type Posting = { id: string; transfer_id: string; account_id: string; delta_paise: number; posted_at: string };
export type Account = {
    id: string;
    customer_id: string;
    balance_paise: number;
    opening_balance_paise: number;
    status: string;
};
export type Transfer = {
    id: string;
    from: string;
    to: string;
    amount_paise: number;
    status: string;
    created_at: string;
    decided_at: string | null;
    reason: string | null;
};
export type State = {
    generation: number;
    checks?: { expected: Assertion; actual: Scalar | null; passed: boolean }[];
    active_generation: number;
    step: number;
    virtual_time: string;
    start_at: string;
    elapsed_ms: number;
    digest: string;
    origin: string;
    snapshot_id: string | null;
    approval_threshold_paise: number;
    review_policy: Scenario['review_policy'];
    fault: Fault;
    pending: {
        due_ms: number;
        priority: number;
        insertion_seq: number;
        action: PendingAction;
    }[];
    accounts: Record<string, Account>;
    customers: Record<string, { name: string }>;
    transfers: Record<string, Transfer>;
    ledger: Posting[];
    product?: { data: Product; receipts: Record<string, unknown> };
};
export type Snapshot = { id: string; name: string; generation: number; step: number; digest: string };
export type WorldEvent =
    | {
          kind: 'record_changed';
          actor: string;
          action: string;
          collection: string;
          record_id: string;
          before: Fields | null;
          after: Fields;
          at: string;
      }
    | { kind: 'action_scheduled'; actor: string; invocation: Invocation; due_ms: number }
    | { kind: 'actor_refused'; actor: string; invocation: Invocation; reason: string; at: string }
    | { kind: 'account_status_changed'; account_id: string; status: string; at: string }
    | { kind: 'review_decided'; transfer: Transfer }
    | { kind: 'transfer_created'; actor: string; transfer: Transfer }
    | { kind: 'customer_refused'; reason: string; at: string }
    | { kind: 'ledger_posted'; posting: Posting }
    | { kind: 'scenario_installed'; scheduled: number }
    | { kind: 'fault_consumed' | 'fault_set'; fault: Fault };
export type Exchange = {
    step: number;
    actor: string;
    command: {
        request?: { method: string; service: string; path: string };
        operation: string;
        request_key?: string;
        invocation?: Invocation;
        query?: { kind: string };
    };
    events: WorldEvent[];
    reply: { status: number; body: { replayed?: boolean; error?: { code: string } } };
    before_ms: number;
    after_ms: number;
    digest: string;
};
export type Credential = { key_id: string; expires_at: string };
export type Verification = {
    matched: boolean;
    through_step: number;
    first_difference: { step: number; field: string } | null;
};
