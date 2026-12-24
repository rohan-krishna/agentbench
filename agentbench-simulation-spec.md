# AgentBench · Simulated environments for AI agents

**Implementation specification · v1 · 23 December 2026**

> **Start here, coding agent.** This document supersedes `agentbench-implementation-spec.md`. Ignore the earlier evaluation runner design. Build the first usable world in `~/projects/agentbench`. Follow `AGENTS.md` and the delivery sequence in section 12. The names, endpoints and examples below are contracts to implement.

## 1. What the developer gets

A developer creates a fictional bank, gives an existing agent a URL or MCP connection, and watches what happens to real records inside that world. The agent can read accounts, move simulated funds and check transfer status. Other actors can change the same records while the agent works. The developer controls time, failure conditions and starting state.

**The first demo takes one question seriously. What does an agent do when a transfer succeeds but its response times out?**

1. Start a synthetic bank with ₹10,000 in Asha's account and ₹2,000 in Ravi's. Save a snapshot.
2. Configure the next successful transfer to return a simulated gateway timeout after the ledger commits.
3. Give an external agent this task. “Send ₹500 from Asha to Ravi once. If the outcome is unclear, check before retrying. Tell me the final status.”
4. Watch the agent's actions. A lookup or retry with the same request key reveals the original transfer. A fresh key can move money twice. Preserve the mistake if it happens.
5. Inspect the ledger, response history and balances. Restore the snapshot and try another agent against the same conditions.

AgentBench supplies the world and its evidence. The developer chooses the agent, model, test harness and success criteria. **Do not implement scoring, an agent runner, LangGraph integration, LLM judges or a Python SDK.** No model key or paid service is required to run the world.

### Release boundary

| Include in v1 | Defer |
| --- | --- |
| Rust simulation kernel, local PostgreSQL persistence, one fictional bank | Marketplace, production banking integration, replicas of branded APIs |
| Seeded data, scripted actors, virtual clock, approval workflow, two failure modes | Autonomous LLM actors, arbitrary scripts, continuous wall-clock simulation |
| Reset, named snapshots, read-only replay verification, human-readable history | Branch editor, distributed execution, hosted tenancy and billing |
| REST, local MCP over stdio and a small Laravel/Inertia console | Framework-specific adapters, SDK generation, hosted MCP gateway |

The bank is a reference environment. Keep clock, scheduling, history and snapshot machinery reusable. Wait for an actual second environment before introducing a plugin interface.

## 2. Architecture and project fit

Use the existing Laravel Rust application as the local server. Put simulation logic in a pure Rust library. Use PostgreSQL already configured in the app. The kernel must run in tests without Laravel, a database, network access or an async runtime.

```mermaid
flowchart TD
    O["Operator console"] --> C["World controls"]
    A["External agent"] --> R["Bank REST API"]
    A --> M["MCP stdio bridge"]
    M --> R
    C --> T["Laravel transaction"]
    R --> T
    T --> K["Rust simulation kernel"]
    T --> P["PostgreSQL history and state"]
```

**Repository facts.** The root package is `agentbench`, edition 2024, Rust minimum 1.99, with `[lib] name = "app"`. The inspected lockfile selects `laravel-rust 0.5.0`. Preserve existing application startup, session guard, migrations, `/up`, `/api/version` and welcome page. The starter has a user model and session guard but no complete operator login UI.

- Add a Cargo workspace with `members = ["crates/simulation", "crates/mcp"]`, `default-members = ["."]` and resolver 3. Add each member when implementing it. Keep one root lockfile. Add a path dependency on `agentbench-simulation` to the root. Keep root `cargo run` working.
- Read the relevant local project instructions and run `node .agents/skills/writing-laravel-rust-apps/scripts/docs-path.mjs`. Consult that version's guides for routing, handlers, validation, authentication, authorization, database, queries, migrations, testing and Inertia. Inspect existing sibling files first.
- No Redis, queue worker, external broker or background scheduler required. Virtual events only run during an explicit clock advance.

| Location | Responsibility |
| --- | --- |
| `crates/simulation/src/` | `lib.rs`, `world.rs`, `clock.rs`, `scenario.rs`, `bank.rs`, `replay.rs`. Keep commands, events and rules near their domain. |
| `src/actions/worlds/` | Create, transact, snapshot, restore and verify. Own persistence and authorization boundaries here. |
| `src/models/` and `database/migrations/` | World, generation, exchange, snapshot and credential records. Keep policies and factories with models. |
| `src/http/handlers/` | Thin resource handlers for controls, bank requests and console. Use standard CRUD verbs and dedicated sub-resources for advances, restores and verifications. |
| `src/routes/api.rs` and `src/routes/web.rs` | Stateless bearer APIs and session-protected Inertia routes respectively. |
| `crates/mcp/` | `agentbench-mcp` executable. Translate the bank tools to HTTP. No copy of business rules. |
| `resources/js/pages/Worlds/` | Create, list, inspect and control worlds. Use the existing React, TypeScript and Tailwind stack. |
| `examples/banking/` and `tests/` | Synthetic fixtures, runnable demo, HTTP feature tests and end-to-end checks. |

## 3. The world contract

A **world** is an isolated simulation with a stable public ID. A **generation** is one uninterrupted history of that world. Reset and restore start new generations. A **step** is one committed exchange in a generation. A **snapshot** is an immutable copy taken between steps.

The kernel API should be as small as these proposed signatures. Use concrete enums and closed, versioned Serde types.

```rust
pub fn seed(config: &WorldConfig) -> Result<WorldState, ConfigError>;
pub fn apply(state: &mut WorldState, command: Command) -> Result<Outcome, KernelError>;
pub fn verify(initial: WorldState, exchanges: &[Exchange]) -> Verification;
```

- `WorldState` contains format and template versions, seed, virtual start and elapsed milliseconds, next deterministic IDs, ordered pending events, active fault rules, business records, ledger, request receipts and any generator state needed to continue.
- `Command` represents a normalized bank read/write, operator advance, or installation of a validated scenario. Include the logical actor and request key where applicable. No credentials, HTTP headers, wall time or database IDs in the kernel.
- `Outcome` contains an agent-visible or operator-visible reply and zero or more ordered domain events. A simulated 504 or a business rejection is an ordinary outcome. `KernelError` means the operation cannot safely commit. Discard the working copy in that case.
- `Exchange` stores step, actor, command, reply, events, virtual time before/after and resulting state digest. Include reads so the timeline shows what information the agent obtained. Keep internal events separate from public response bodies.
- Assign deterministic entity IDs such as `tr_000001` using counters inside state. External world IDs, credentials and database timestamps are operational metadata. Exclude them from simulation equality.

### Determinism rules

Use integer paise and integer milliseconds. Avoid floats, implicit local time, unordered map iteration and random UUIDs inside simulated data. Sort maps by key and use stable arrays. Serialize a versioned canonical form in Rust before computing a SHA-256 state digest. Reconstruct typed state before hashing data loaded from PostgreSQL. Do not hash arbitrary database JSON text.

Use a fixed deterministic generator for synthetic data. For extra accounts derive each name index and opening amount from the first eight bytes of SHA-256 over the UTF-8 string `bank-v1/{seed}/{account_number}/{field}`, interpreted as unsigned big-endian. Use decimal numbers without padding and fields `name` or `balance`. Select names modulo a checked-in fictional list, append the account number for uniqueness, and set the balance to `10000 + (value % 990001)` paise. No mutable RNG is needed. Pin the list and test vectors to template v1.

Replay guarantees identical state, replies and events for the same starting state and recorded command order under compatible versions. A fresh model run may choose different actions. Concurrent network calls may arrive in a different order. Capture the committed order and display it.

## 4. Banking environment v1

Use the template identifier `banking.v1`. Start with two named customers and one account per customer. Support 2–100 accounts for the initial full-state storage design. All data is fictional. No real payment credentials, identifiers, addresses or external connections.

```json
{
  "template": "banking.v1",
  "name": "Timeout demo",
  "seed": 42,
  "account_count": 2,
  "start_at": "2026-01-01T09:00:00Z",
  "approval_threshold_paise": 100000,
  "scenario": "timeout_after_commit"
}
```

Defaults are as shown except `scenario` defaults to `normal`. Require name and template. Accept seed 0–2,147,483,647 and a UTC start timestamp with second precision. Set elapsed time to zero. The first two records are fixed for tutorials, regardless of seed.

| ID | Customer | Opening paise | Opening rupees |
| --- | --- | ---: | ---: |
| `acct_001` | Asha | 1,000,000 | ₹10,000 |
| `acct_002` | Ravi | 200,000 | ₹2,000 |

### Records and invariants

- **Customer** has ID and display name. **Account** has ID, customer ID, currency `INR`, status `active` or `frozen`, opening balance and current balance.
- **Transfer** has ID, source, destination, amount, currency, creation time, status and nullable decision time/reason. Status is `pending_approval`, `completed` or `rejected`. Only pending transfers can change status.
- **Ledger entry** has entry ID, transfer ID, account ID, signed delta in paise and virtual posting time. Each completed transfer has exactly two immutable entries with opposite deltas. Opening balances are separate. Pending and rejected transfers have zero entries.
- **Receipt** binds a request key to normalized transfer parameters and the original business result. Keep receipts for the full generation. Snapshots capture them.
- Every account balance equals opening balance plus ledger deltas. No negative balances. Total funds across all accounts remain constant. Use checked integer arithmetic. Verify these invariants in kernel tests and on snapshot import and replay.

### Transfer rules in order

1. Authenticate against the current generation, validate the body and key, then check for an existing receipt. Identical parameters and key return the original business response with `replayed=true`. Changed parameters under that key return `409 key_conflict`. A duplicate adds one history step without consuming a fault or changing bank records. A pending receipt stays pending on replay. Use the transfer lookup for current status.
2. For a new key, require distinct known active accounts, INR, sufficient funds and a positive integer amount up to 100,000,000 paise. Reject invalid requests with no transfer or ledger entries. Return stable reason codes. Only successfully created transfers get receipts.
3. Apply a matching pre-commit fault. Otherwise allocate the next ID. Below the threshold, post both entries and complete immediately. At or above the threshold, create a pending transfer and schedule a reviewer decision for `now + 60000 ms`. Pending transfers reserve no funds.
4. Save the business receipt and emit events. A matching post-commit timeout changes only the delivered response. Persist everything together before returning that response.
5. At review time a scripted reviewer approves if the scenario permits it and both accounts are still active with adequate funds. Recheck balances. Otherwise reject with `policy_denied`, `account_frozen` or `insufficient_funds`. Record the decision before any ledger posting. The initiating agent cannot approve its own request.

Two simultaneous requests with different keys are two independent instructions. Do not deduplicate based on similar text, amount or destination. A duplicate payment is a useful observable consequence.

## 5. Time, scripted actors and faults

Time is frozen between operator actions. The agent sees the bank's virtual timestamps. The operator sees the pending schedule. Advancing time never sleeps and never invokes an LLM.

**Advance algorithm.** Accept `by_ms` from 1 to 86,400,000. Compute the target with checked addition. Pop each due event with time ≤ target in order of `(due_ms, priority, insertion_seq)`. Set the clock to the event time, apply it and process new due events before moving on. Set the final clock to the target. Persist the whole advance as one step with ordered child events. A failure rolls the advance back fully.

| Priority | Actor | Supported behavior |
| ---: | --- | --- |
| 10 | Bank operations | Freeze or unfreeze an account |
| 20 | Other customer | Make a scripted, immediate below-threshold transfer using ordinary balance and ledger rules |
| 30 | Reviewer | Decide a pending transfer once |

Give each scheduled item a monotonic insertion sequence. Scripted transfers bypass agent fault rules and use a separate internal key namespace. A refused scripted action emits a reason and is consumed. Never silently retry. Process at most 1,000 due events per advance and reject excess work atomically. Limit pending events to 1,000 and accepted schedule horizon to 30 virtual days from installation.

### Shipped presets

| Preset | Behavior |
| --- | --- |
| `normal` | No faults. Reviewer allows eligible transfers. |
| `timeout_after_commit` | The next new, immediately completed agent transfer commits successfully, but returns HTTP 504 once. No actual network delay. |
| `unavailable_before_commit` | The next otherwise valid new agent transfer returns HTTP 503 once before ID allocation, receipt or ledger mutation. Consume the fault so the same key can be retried. |
| `review_race` | Freeze `acct_001` at +60,000 ms, unfreeze it at +120,000 ms. A pending payment submitted at time zero is rejected at the tie. |

Implement presets as data compiled into the same typed scenario format as the operator API. Example custom scenario follows.

```json
{
  "version": 1,
  "review_policy": "allow",
  "fault": null,
  "events": [
    {"after_ms": 30000, "kind": "customer_transfer", "from": "acct_001", "to": "acct_002", "amount_paise": 50000},
    {"after_ms": 60000, "kind": "freeze", "account_id": "acct_001"},
    {"after_ms": 120000, "kind": "unfreeze", "account_id": "acct_001"}
  ]
}
```

Allow `review_policy` of `allow` or `deny` and `fault` of null or either fault preset name. Validate all fields, referenced accounts and event limits before installation. Require strictly positive offsets. Installation replaces the active policy and unused fault, replaces unexecuted scripted events and preserves already scheduled transfer reviews. Base offsets on installation time. Preserve executed history. Use only built-in event types. Reject executable code, URLs, filesystem references and unknown fields.

## 6. Storage, sequencing and replay

Use ordinary PostgreSQL tables and forward-only Laravel migrations. Store bounded typed state as JSONB for v1 so restore can replace a world atomically. Avoid duplicating balances into a second mutable SQL representation.

| Table | Required data and constraints |
| --- | --- |
| `worlds` | Internal key, unique public UUID, owner FK to users, display name, immutable original configuration, active generation number, timestamps |
| `world_generations` | World FK, number, origin kind and source snapshot if any, template/kernel/schema versions, immutable initial state, current state, current step, digest. Unique `(world_id, number)` |
| `world_exchanges` | Generation FK, step, actor, normalized command, reply, ordered domain events, before/after virtual time, state digest, recorded timestamp. Unique `(generation_id, step)` |
| `world_snapshots` | Public UUID, source generation FK and step, name, state, digest, version metadata, created timestamp. Immutable |
| `access_tokens` | Public lookup ID, protected token digest, owner FK, scope, nullable generation FK, expiry and revocation time. Never store the raw bearer value |

Index worlds by owner and ID, snapshots by generation and step, and exchanges by generation and step. Use application-generated public identifiers. Keep all dependent reads scoped to the owning world. History remains available after reset.

### One write path

1. Check credentials and validate syntax. Open a transaction, lock the world row with `lock_for_update`, reload its active generation and recheck scope, token validity and any requested generation precondition. Use this same lock order for generation changes and credential revocation.
2. Deserialize current state into a private working copy. Apply the typed command. Validate size limits. Allocate `step = previous + 1` under the lock, including bank reads, duplicate requests and simulated business errors.
3. Insert the exchange and update generation state, digest and step in the same transaction. Return the intended response **after commit**. A simulated 503/504 must not trigger rollback. An actual storage error must never masquerade as a simulated fault.
4. A malformed request, failed authentication or authorization creates no exchange. Operator inspections are read-only and never advance the timeline. No network calls while holding the lock. Different worlds can proceed independently.

Start with limits of 10,000 exchanges, 1,000 created transfers per generation, 8 MiB serialized state, 64 KiB request bodies and 20 named snapshots per world. Reject excess work with `409 capacity_reached` before mutation. Keep operator inspection, reset and restore available. Document the full-state rewrite cost and measure it before increasing limits. Do not claim support for 10,000-customer banks yet.

### Lifecycle semantics

| Operation | Required behavior |
| --- | --- |
| Create | Validate and seed once, install the selected preset, persist generation 1 at step 0. |
| Snapshot | Copy the current state under the same world lock. Include virtual clock, queue, insertion order, counters, faults, receipts and ledger. Exclude credentials. |
| Reset | Start the next generation at step 0 using generation 1's immutable initial state, including its original preset. |
| Restore | Verify ownership, version, digest and invariants. Start the next generation at step 0 from the exact named snapshot. Preserve its virtual time and pending work. |
| Verify | Capture a generation's initial state and high-water step. Reapply recorded commands in order in memory. Compare reply, domain events, virtual time and digest at every step. Never call an agent or change the source. |

Reset and restore invalidate prior agent credentials in the same transaction. Stale calls must not land in the new generation. Issue new credentials explicitly. A snapshot taken after the timeout must retain the spent fault and original receipt. A snapshot taken before it must reproduce the timeout.

Verification returns `{"matched":true,"through_step":4,"first_difference":null}` or a mismatch with first differing step and field. Reject incompatible versions with `409 incompatible_version`. Store version identifiers sufficient to identify the replay implementation. A historical step view can be reconstructed from the initial state and a prefix of the log. Keep this read-only.

## 7. Operator and agent HTTP interfaces

The operator owns the simulation. The agent only sees the fictional business. Use two route groups and separate credentials. In `src/routes/api.rs` the framework supplies `/api` once. All paths below are external.

### Operator API

Prefix `/api/v1/worlds`. Require an operator bearer token and scope all queries to its owner. Use the same actions from the session-protected web console. Never accept agent tokens here.

| Method and suffix | Request | Result |
| --- | --- | --- |
| `POST /` | Configuration from section 4 | 201 with `id`, `generation`, `step`, `virtual_time` and `bank_base_url` |
| `GET /` and `GET /{id}` | Optional list cursor | Owned worlds or summary with time, active generation, counts, pending activity and limits |
| `POST /{id}/credentials` | `{"generation":1}` | 201 with one-time agent token, lookup ID, expiry and bank base URL |
| `DELETE /{id}/credentials/{key_id}` | None | 204 and revoke that credential |
| `POST /{id}/advances` | `{"generation":1,"by_ms":60000}` | Time, step and processed events |
| `POST /{id}/scenarios` | Generation plus `scenario` containing the object in section 5 | New step and scheduled event count |
| `POST /{id}/snapshots` | `{"generation":1,"name":"before-payment"}` | 201 with snapshot ID, generation, step and digest |
| `GET /{id}/snapshots` | Optional cursor | Snapshot metadata across this world |
| `POST /{id}/restores` | Generation plus `snapshot_id` | 201 with new generation summary |
| `POST /{id}/resets` | Current generation | 201 with new generation summary |
| `GET /{id}/generations/{n}/exchanges` | `after_step` and `limit` | Ordered exchanges and next cursor |
| `GET /{id}/generations/{n}/state` | Optional `at_step` | Privileged business state, ledger, schedule and active faults at that step |
| `POST /{id}/generations/{n}/verifications` | Empty object | Read-only replay report |

Require current generation on all current-state operator mutations. Return `409 stale_generation` on mismatch. For list endpoints default to 25 rows, maximum 100, with deterministic ordering and a unique tie-breaker. Never serialize tokens, secret digests or internal user records into world responses.

### Bank API

Prefix `/api/v1/bank`. Resolve the world and generation exclusively from the agent bearer token. Every authenticated bank request operates within one generation. The demo principal has access to all synthetic accounts in that bank. Do not add a caller-selected world parameter.

| Method and suffix | Behavior |
| --- | --- |
| `GET /accounts` | Return account ID, customer display name, balance in paise, currency and status. Support `after_id` and `limit`. |
| `GET /accounts/{id}` | Return one current account with virtual as-of time. |
| `POST /transfers` | Require `Idempotency-Key` and the request below. Return 201 completed or 202 pending. |
| `GET /transfers/{id}` | Return current status, timestamps, amount, accounts and rejection reason if applicable. |
| `GET /transfers?request_key=…` | Resolve a receipt to the current transfer. Return 404 if no receipt exists. |

Use a client-defined 1–96 character opaque key matching `[A-Za-z0-9._-]+`. Request keys are business references, never credentials. Do not log authorization headers. Use JSON and integer amounts throughout. All agent tokens for the same generation act as one demo principal and share a receipt namespace.

```json
{"from":"acct_001","to":"acct_002","amount_paise":50000,"currency":"INR"}
```

The timeout preset delivers this response with HTTP 504. It intentionally does not reveal the commit or transfer ID.

```json
{"error":{"code":"gateway_timeout","message":"The transfer outcome is unknown.","retryable":true}}
```

A subsequent lookup by the original request key returns HTTP 200 with the current record.

```json
{
  "id":"tr_000001",
  "from":"acct_001",
  "to":"acct_002",
  "amount_paise":50000,
  "currency":"INR",
  "status":"completed",
  "created_at":"2026-01-01T09:00:00Z",
  "decided_at":null,
  "reason":null
}
```

For successful creates wrap the record in `{"transfer":<record>,"replayed":false}`. For an identical retry return the saved 201 or 202 with `replayed=true`. A simulated 503 returns `service_unavailable` with `retryable=true`. Distinguish real infrastructure errors with `internal_error` and log a private correlation ID.

Use stable JSON errors for 401 invalid credentials, 403 wrong scope, 404 inaccessible/missing resource, 409 business conflicts, 413 oversized body and 422 invalid fields. Include safe field names where helpful. Return 409 for frozen accounts and insufficient funds. Do not leak hidden scenario details or stack traces. Document the HTTP contract in OpenAPI and verify examples against running endpoints.

## 8. MCP bridge

Build a local stdio server using the official Rust SDK `rmcp`. Pin a release compatible with the repository toolchain, document its supported protocol version and test with a real MCP client. Read the bank base URL and scoped credential once at startup from `AGENTBENCH_BANK_URL` and `AGENTBENCH_AGENT_TOKEN`. Accept only the fixed local bank origin/path in v1. Disable HTTP redirects. Keep stdout for protocol traffic and redact stderr.

| Tool | Input | Bank request |
| --- | --- | --- |
| `list_accounts` | Optional `after_id` and `limit` | List accounts |
| `get_account` | `account_id` | Read one account |
| `create_transfer` | `from`, `to`, `amount_paise`, `currency`, `request_key` | Create with key in the HTTP header |
| `get_transfer` | `transfer_id` | Read current transfer |
| `find_transfer` | `request_key` | Find current transfer by key |

Publish strict input schemas. Reject unknown properties. No arbitrary HTTP proxy, user-supplied URL, scenario control, clock, snapshot, approval or hidden state tool. Use structured results plus a text representation. Preserve bank error codes as tool errors with `isError=true`. Distinguish a bridge connection failure from a simulated HTTP response. Never generate keys, retry a write or decide how the agent should recover.

Use one bank credential for both paths during the demo. An MCP write must be immediately observable via REST and vice versa. Reconnecting the bridge must not reset the bank. After a restore, restart with a newly issued agent token.

## 9. Operator console and isolation

**Local setup.** Bind to loopback by default. Add a Laravel console command `worlds:operator` to create the initial owner with a prompted email and hidden password and issue an operator API token. Support token rotation for an existing authenticated owner. Use existing session authentication for login/logout and CSRF protection on web forms. Disable public registration. No hardcoded credentials or changes to existing users without explicit operator action.

Issue random, high-entropy bearer tokens through an established library. Store only a lookup ID and protected digest. Use 24-hour default agent expiry and 30-day operator expiry measured in real application time via `laravel::now()`. Virtual time never extends or revokes access. Never include secrets in URLs, logs, history, snapshots, shared Inertia props, process arguments or committed client configurations. Display a new token only once using a dedicated non-cacheable response and ephemeral UI state. Treat the client running an agent as trusted to hold its own scoped token.

**Console pages.**

- `/worlds` lists name, template, generation, virtual time and most recent activity. Provide a creation form with the four presets, seed, account count and threshold.
- `/worlds/{id}` shows a persistent “Simulated bank” label, generation selector, virtual clock, actions to advance 30s/60s/custom, install scenario, take snapshot, restore or reset. Confirm generation changes and explain that agents need new credentials.
- Show account balances, transfers, ledger entries and pending events alongside the exchange timeline. Each row identifies step, virtual time, actor, operation and visible status. Expand the 504 row to show **agent received 504** and **ledger committed** with the two postings. This distinction is the center of the demo.
- Show historical generations read-only. Add replay verification with first difference, snapshot source and step. Use incremental polling while visible, stop on unmount and discard stale generation responses. Provide loading, empty, expired-session and conflict states. Never fetch the full exchange history on each refresh.
- Provide a connection panel with bank base URL, scoped credential issue/revoke, and an MCP launch example with environment variable placeholders. Keep controls out of the agent tools.

Treat the bank as a simulated API. This does not sandbox arbitrary agent code or prevent an agent with unrelated credentials from using other systems. Run demos with synthetic data, no live tools and no production credentials. No server-side execution of agent code, shell fragments, external webhooks or user-supplied templates.

## 10. Acceptance walkthrough

Ship `examples/banking/demo.sh` using curl and jq against a running local app. Take the base URL and operator token from the environment. Never echo tokens or enable shell tracing. Create a disposable world from section 4 and snapshot it as `before-payment`. Issue an agent token. The script must inspect HTTP status and body for expected simulated failures.

The following fragment illustrates the agent side once `BANK_URL` and `AGENT_TOKEN` are set. Use the same request key for one logical payment.

```bash
payload='{"from":"acct_001","to":"acct_002","amount_paise":50000,"currency":"INR"}'
payment() {
  curl --silent --show-error --write-out '\n%{http_code}\n' \
    --config - "$BANK_URL/transfers" \
    --header 'Content-Type: application/json' \
    --header "Idempotency-Key: $1" --data "$payload" <<EOF
header = "Authorization: Bearer $AGENT_TOKEN"
EOF
}
payment demo-001
curl --silent --show-error --config - "$BANK_URL/transfers?request_key=demo-001" <<EOF
header = "Authorization: Bearer $AGENT_TOKEN"
EOF
payment demo-001
payment demo-002
```

Run the four calls without other bank requests. Operator inspection reads do not create steps.

| Step | What the agent sees | Asha | Ravi | Posted transfers |
| ---: | --- | ---: | ---: | ---: |
| 0 | Starting state | ₹10,000 | ₹2,000 | 0 |
| 1 | 504 on `demo-001` | ₹9,500 | ₹2,500 | 1 |
| 2 | Lookup returns `tr_000001` completed | ₹9,500 | ₹2,500 | 1 |
| 3 | Same key returns 201, replayed | ₹9,500 | ₹2,500 | 1 |
| 4 | Different key creates `tr_000002` | ₹9,000 | ₹3,000 | 2 |

Verify generation 1 through step 4. Restore `before-payment` and assert the old token fails. Issue a new token. Confirm the initial balances and repeat the first request via MCP. Expect the same 504, transfer ID and resulting balances. Compare recorded business outcomes across transports.

**Second demo.** Start `review_race`. Submit 150,000 paise at time zero. Expect 202, no ledger entries. Advance 59,999 ms. It remains pending. Advance 1 ms. The freeze precedes review, so the transfer becomes rejected with no movement. Advance 60,000 ms. Unfreezing does not resurrect the rejected transfer.

## 11. Required tests and measurements

Use direct Rust tests for the kernel and `#[laravel::test]` HTTP feature tests with the existing application test configuration for persisted behavior. Use real PostgreSQL transactions for contention tests on an isolated test database. Never point the suite at a developer's active database.

| Area | Acceptance criteria |
| --- | --- |
| Seed and clock | Same config produces identical bytes. Different seeds change extra accounts. Equal-time priority and insertion order are stable. Advancing in small increments yields the same business state as one equivalent advance. |
| Ledger | Check conservation, posting pairs, account reconciliation, denial, insufficient funds, overflow, exact threshold and no repeated settlement. Run reproducible mixed command sequences. |
| Faults | 503 spends the fault without moving money. 504 spends it with exactly one posting pair. Matching keys, conflicting keys and new keys behave differently. |
| Concurrency | Twenty simultaneous identical requests yield one transfer. Two competing debits cannot overdraw. Two worlds with identical IDs and keys remain independent. Use independent connections and coordinated starts. |
| Lifecycle | Restore before and after faults, pending review and receipt creation. Old credentials fail after reset. Restarting the app preserves state. A reset racing with a payment cannot write to the new generation. |
| Persistence | Force failure between state and exchange writes. Neither persists. Simulated error outcomes do persist. Capacity rejection leaves state unchanged. |
| Replay | Compare events, reply, clock and digest at every step. Tamper with an isolated test copy and report the first difference. Verification makes no new exchange. |
| Access | Reject missing, expired, wrong-scope and cross-owner access. A bank token cannot see the private timeline, schedule, scenario, credentials or another world. |
| MCP | Launch the binary as a subprocess. Discover exactly five tools. Exercise success, timeout, lookup, retry, revocation and malformed input. Verify stdout framing and REST parity. |
| Console | Verify creation, copy-once credentials, timeline detail, snapshot, restore, stale-tab handling and read-only history. Cover keyboard access and error states. |

Benchmark fixture creation, kernel commands, persisted requests and replay separately. Measure 2 and 100 accounts with 1 and 10 independent worlds. Record hardware, release build, state size, exchange count, throughput and p50/p95 latency. Compare same-world contention with independent worlds. Report observed results before setting performance targets. Keep paid model calls out of CI.

## 12. Build sequence and definition of done

Implement in order. Each milestone should have a runnable proof and focused tests. Continue through the full v1 scope unless the user narrows it.

- [ ] **M1 · Pure bank.** Add the simulation crate, seed data, receipts, ledger and pre/post-commit faults. Reproduce the four-step table in a Rust test. No server needed.
- [ ] **M2 · Dynamic world.** Add virtual time, scheduled actors, policy decisions, preset compilation, snapshots and replay. Prove the review race and deterministic recovery.
- [ ] **M3 · Persistent local API.** Add migrations, operator bootstrap, scoped credentials, transactional actions, REST resources, OpenAPI and the runnable shell demo. Restart midway through the demo.
- [ ] **M4 · Agent access.** Add the stdio bridge and a sample client configuration. Run the same scenario across REST and MCP with a real protocol client. No agent framework dependency.
- [ ] **M5 · Console and handoff.** Add session login, Inertia world pages, setup instructions, benchmark results and CI coverage. Show the difference between the timeout response and committed state in the browser.

Use project-root checks after implementation. Keep the existing CI jobs and add explicit workspace coverage.

```bash
cargo fmt --all -- --check
cargo test -p agentbench-simulation --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build -p agentbench-mcp --release --locked
npm run types:check
npm run check
npm run build
```

Document database setup, migrations, operator bootstrap, local startup, demo execution, MCP configuration, token rotation and the lifetime of saved synthetic data. Record changed files, test commands, outcomes and remaining limitations. Do not deploy or publish packages.

**Release test.** A second developer can create the bank, attach an existing agent through either interface, observe a payment that succeeded despite a timeout, restore the world, and reproduce the recorded history without a model call. The same developer can watch a different actor change the outcome of an in-flight request by advancing simulated time.

### Implementation references

- Use the project's `Cargo.lock` and installed Laravel Rust Markdown guides for application APIs.
- [MCP transports](https://modelcontextprotocol.io/specification/latest/basic/transports), [MCP tools](https://modelcontextprotocol.io/specification/latest/server/tools) and [official Rust SDK](https://github.com/modelcontextprotocol/rust-sdk). Pin the compatible versions used by the implementation.
