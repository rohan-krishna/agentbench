# AgentBench · Rust evaluation engine and Python SDK for LangGraph

**Implementation brief • Milestone 1 • Contract v1**

Build a local regression runner for developers who already have a compiled LangGraph graph. They should be able to run a dataset against it, catch a bad tool call even when the answer sounds correct, and rerun only failures. The default path needs no judge, account, server, database service or provider key. A graph that calls a paid model still incurs its own charges.

**First proof of value.** A synthetic agent replies “Transfer complete” after writing two ledger entries. AgentBench must flag the duplicate, show the failed assertion, and return a failing CI status. Fix the graph, rerun that case and verify exactly one write. Change an assertion and rescore recorded evidence with zero graph calls.

## 1. Scope and decisions

Implement sections 2–12 in order of the delivery checklist in section 13. All interfaces below are proposed contracts to build. The starter currently supplies the Laravel application only.

| Build in this milestone | Leave for later |
| --- | --- |
| Independent Rust library and executable, JSONL input, bounded scheduling, deterministic assertions, SQLite history, compact reports | Laravel/Inertia dashboard, hosted ingestion, organizations and billing |
| Python sync and async entry points, compiled LangGraph adapter, callbacks, optional external state observer | Other frameworks, graph authoring, automatic tool replacement, remote execution |
| CLI run, validate, failed subset, explicit offline rescore, CI exit codes | Git-aware selection, automatic execution cache, baseline comparison, arbitrary plugins, LLM judges |
| Small in-memory ledger fixture and offline test suite | General banking simulator, human approval orchestration, live financial systems |

Design choices for v1 are **one Rust subprocess per evaluation**, **one existing Python event loop for graph work**, and **one local SQLite file**. The compiled graph can close over Python clients and tools. Keep it in Python. Rust owns everything that decides which work runs or whether it passed. This also lets a later Laravel dashboard read completed evaluations without booting the web application in CI.

### Repository constraints

- Work in `~/projects/agentbench`. Read `AGENTS.md` and adjacent files. The root package is `agentbench`, edition 2024, Rust minimum 1.99, with `[lib] name = "app"`. `Cargo.lock` pins `laravel-rust 0.5.0`. `src/main.rs` starts `app::configure().run()`. Preserve these and existing API, health, web, auth and test behavior.
- Extend the root `Cargo.toml` with a workspace. Keep the existing package as the default. Use one root lockfile and existing root profiles. Do not rename the root binary, initialize a second app, enable Laravel SQLite or run Laravel migrations for engine data.

```toml
[workspace]
members = ["crates/engine"]
default-members = ["."]
resolver = "3"
```

- Use `node .agents/skills/writing-laravel-rust-apps/scripts/docs-path.mjs` before framework work. Read the installed `structure.md`, `console.md`, `routing.md` and `testing.md` where relevant. Follow the project instructions for additional areas. No web routes, jobs, UI changes or Laravel boot dependency in this milestone.
- Keep the engine dependency tree small. Start with Serde, serde_json, thiserror, Tokio, clap, UUID, a UTC timestamp library and rusqlite with bundled SQLite. Add a digest library for dataset identity. Use a dedicated blocking writer for SQLite. Check compatibility with the declared Rust minimum and root lockfile. Avoid ORMs, brokers and network clients here.

| Proposed path | Responsibility |
| --- | --- |
| `crates/engine/Cargo.toml` | Package and binary `agentbench-engine`, library `agentbench_engine`, private |
| `crates/engine/src/lib.rs`, `main.rs` | Public engine operations and thin CLI entry point |
| `crates/engine/src/dataset.rs`, `score.rs`, `run.rs` | Validated cases, pure checks, run state machine |
| `crates/engine/src/protocol.rs`, `store.rs`, `report.rs` | JSON framing, migrations and transactions, summaries |
| `crates/engine/tests/` | Direct engine and real subprocess tests |
| `sdk/python/pyproject.toml`, `sdk/python/src/agentbench/` | Installable package, typed public API, CLI, process transport and LangGraph adapter |
| `sdk/python/tests/`, `fixtures/v1/` | Python tests and shared valid/invalid protocol, dataset and report examples |
| `examples/fintech/` | Runnable synthetic graph, dataset and deliberately faulty variant |

Add `.agentbench/`, Python environments, caches and build outputs to ignore rules. Keep committed synthetic fixtures visible. Track `uv.lock` under the Python project. Use a working distribution name such as `agentbench-local`, import `agentbench`, console script `agentbench`. Check distribution availability separately before public release.

## 2. Developer experience

The following is the first working example to ship. Use Python 3.11+ with a locked, tested LangGraph >=1.1,<2 and compatible langchain-core 1.x. Exercise Python 3.11 and 3.12 in CI. Target the v1 invoke result shape explicitly. No hosted tracing dependency.

```python
from agentbench import evaluate
from examples.fintech.graph import graph, observe_ledger

report = evaluate(
    agent=graph,
    dataset="examples/fintech/cases.jsonl",
    concurrency=8,
    observe=observe_ledger,
)
print(report.run_id, report.passed, report.failed, report.errors)
report.assert_passed()
```

```python
from agentbench import aevaluate

async def check(graph, observe_ledger):
    return await aevaluate(
        agent=graph,
        dataset="examples/fintech/cases.jsonl",
        observe=observe_ledger,
        concurrency=50,
        timeout_ms=30_000,
    )
```

| Keyword | Contract |
| --- | --- |
| `agent` | Required compiled graph exposing async `ainvoke`. Reject a builder or sync-only object before dispatch. |
| `dataset` | Required local file path, resolved relative to caller's working directory. Rust reads it. |
| `concurrency` | Integer 1–256, default 8. Bounds simultaneous cases across the run. |
| `timeout_ms` | Integer 1–3,600,000, default 30,000 per case. Includes graph and observer. |
| `config` | Optional Python RunnableConfig mapping. Remains in Python. See section 6. |
| `observe` | Optional async function `observe(ctx) -> dict` reading the test system after the graph returns. |
| `project_output` | Optional pure sync function `project_output(raw) -> dict` replacing the default state projection. |
| `history` | Local path, default `.agentbench/history.sqlite3`. Create parent if needed. |
| `record` | `"summary"` by default or explicit `"evidence"` to enable offline rescore. |
| `failed_from` | Optional previous run UUID selecting failures and errors for fresh execution. |
| `engine_path` | Explicit executable path. Otherwise use `AGENTBENCH_ENGINE` then `agentbench-engine` on PATH. |

Both functions are keyword-only. `evaluate` calls `asyncio.run` once and gives a clear “await aevaluate(...)” error in an active loop. No nested loops or monkey patching. Return a typed `RunReport` with the fields in section 9. Ordinary assertion failures and case errors return reports. `assert_passed()` raises `EvaluationFailed` carrying that report on any nonzero status. Dataset/config errors raise `InvalidEvaluation`, broken engine or storage raises `EngineError`, external task cancellation propagates after cleanup.

### CLI

Run these from the root with the SDK and engine installed and the project root on `PYTHONPATH`. The first run intentionally exits 1. Set `RUN_ID` to its printed UUID for both subsequent commands. Ship `revised.jsonl` as the test-only fixture described in section 10.

```bash
agentbench validate examples/fintech/cases.jsonl
agentbench run examples/fintech/cases.jsonl --agent examples.fintech.graph:graph \
  --observe examples.fintech.graph:observe_ledger --concurrency 8 --record evidence --json
agentbench run examples/fintech/cases.jsonl --agent examples.fintech.graph:fixed_graph \
  --observe examples.fintech.graph:observe_ledger --failed "$RUN_ID"
agentbench rescore "$RUN_ID" examples/fintech/revised.jsonl --json
```

- `run` imports trusted `module:attribute` arguments only. Support `--project-output`, `--timeout-ms`, `--history` and corresponding SDK options above except arbitrary Python config. Validate import names, never evaluate expressions. Document how to put the example package on the import path. No imports from dataset content.
- Python delegates `validate` and `rescore` to the Rust binary with identical arguments. The binary also exposes `serve-stdio` for the SDK. Validation and rescore require no Python or graph. Use `--history` for rescore. No extra daemon.
- Human output shows run ID, counts, elapsed time and failing case/check IDs with reason codes. `--json` writes one final document to stdout. Diagnostics go to stderr. For CLI runs reserve stdout before importing user code and route normal graph prints to stderr. Library calls leave the caller's streams alone.
- Exit `0` for all selected cases passing, `1` for assertion failures only, `2` for invalid usage, selection or input, `3` for any case error or infrastructure failure, `130` for Ctrl-C. Errors outrank failures. Validation success emits `{"v":1,"valid":true,"cases":2}` for a two-case file. Fatal JSON output uses `{"v":1,"error":{"code":"invalid_dataset","line":2,"field":"/checks/0/op"}}` with nullable line and field.

## 3. Dataset contract

UTF-8 JSON Lines. Each nonblank physical line is one case. Preserve file order and report 1-based physical line numbers. Start with these two lines in `cases.jsonl`. Amounts are integer paise, so `5000` represents ₹50.00.

```jsonl
{"v":1,"id":"approved-001","input":{"amount":5000,"currency":"INR","approved":true},"checks":[{"id":"reply","op":"eq","path":"/output/status","value":"completed"},{"id":"once","op":"count_eq","path":"/state/transfers","value":1},{"id":"amount","op":"eq","path":"/state/transfers/0/amount","value":5000},{"id":"currency","op":"eq","path":"/state/transfers/0/currency","value":"INR"},{"id":"approved","op":"eq","path":"/state/transfers/0/approved","value":true},{"id":"order","op":"ordered","path":"/state/events","value":["approval_received","transfer_written"]}]}
{"v":1,"id":"pending-001","input":{"amount":5000,"currency":"INR","approved":false},"checks":[{"id":"reply","op":"eq","path":"/output/status","value":"pending_approval"},{"id":"no-write","op":"count_eq","path":"/state/transfers","value":0}]}
```

- Require exactly `v`, `id`, `input` and `checks`. Allow optional `tags`, an array of at most 32 unique IDs. IDs match `[A-Za-z0-9][A-Za-z0-9_.-]{0,95}` with full-string matching. Require unique case IDs per file and unique check IDs per case. `input` must be a JSON object. Each case has 1–64 checks.
- Reject unknown versions, fields, duplicate object keys, unsupported operators, malformed paths, empty datasets, nonfinite numbers and integers outside signed 64-bit range. Apply recursively. Limit JSON nesting to 32 levels, dataset to 32 MiB and 10,000 cases, and physical line to 256 KiB before parsing. Bound reads even if a newline never arrives.
- Validate **the entire dataset before executing any graph**. Reject `/state` checks without an observer at run startup. Standalone validation checks syntax and reports required capabilities in human output. Rust reads the file once into a bounded validated snapshot. Store a SHA-256 digest of exact file bytes for provenance. Never send expected values or scoring rules into the graph.
- Keep case inputs separate from graph configuration. No executable snippets, URLs to fetch, arbitrary fixture imports, secrets or paths to load from a case.

## 4. Evidence and deterministic scoring

Rust evaluates every check against one immutable JSON document per successful execution. Define `score(checks, evidence) -> Vec<CheckResult>` as a pure function with stable ordering. No clock reads, I/O or model calls. Example of a faulty graph that still claims success follows.

```json
{
  "output": {"status": "completed", "message": "Transfer complete"},
  "state": {
    "transfers": [
      {"amount": 5000, "currency": "INR", "approved": true},
      {"amount": 5000, "currency": "INR", "approved": true}
    ],
    "events": ["approval_received", "transfer_written", "transfer_written"]
  },
  "tools": [{"name":"transfer","status":"ok"},{"name":"transfer","status":"ok"}],
  "metrics": {"model_calls": 0, "input_tokens": 0, "output_tokens": 0}
}
```

`output` is projected graph output. `state` is independently observed state or null. `tools` records observed tool attempts in start order. `metrics` covers observed model callbacks. A tool proposal, tool attempt, successful tool return and committed side effect are different evidence. For financial outcomes assert ledger state.

Use RFC 6901 JSON Pointer with one of these four roots. Decode `~1` and `~0`, reject invalid escapes, wildcards and append syntax. For arrays accept zero or a positive decimal index without leading zeros. Distinguish a missing path from an existing null. No coercion, case folding, trimming or fuzzy matching.

| `op` | Required `value` | Pass rule |
| --- | --- | --- |
| `eq` | Any JSON | Deep typed equality. Ignore object key order, preserve array order, distinguish integers from floating-point values and booleans. |
| `exists` | Omit | Path resolves, including to null. |
| `contains` | Nonempty string | Actual string contains the literal substring. |
| `count_eq` | Nonnegative integer | Actual array has exactly this length. |
| `ordered` | Nonempty array of strings | Expected events appear as a subsequence of a string array, consuming distinct positions. Extra events are allowed. |
| `lte` | Nonnegative integer | Actual nonnegative integer is at or below the limit. |

Evaluate all checks without short-circuiting. Each returned result contains `id`, `passed` and `reason`, one of `ok`, `missing_path`, `wrong_type`, `mismatch`, `limit_exceeded` or `out_of_order`. Use `mismatch` for unequal counts and failed containment. For `eq` use `mismatch` on any inequality. Never include raw actual or expected data in summary reports. Include expected and actual **counts only** for array length mismatches.

The duplicate example must fail only `once` with `expected_count: 1` and `actual_count: 2`. An ordered subsequence alone does not prove approval preceded the first write. For stricter policies also check the first event or the exact event array and the committed count. Never allow an empty check list or missing evidence to yield a vacuous pass.

## 5. Rust ↔ Python protocol

Use UTF-8 newline-delimited JSON over the child's stdin and stdout. Python starts `agentbench-engine serve-stdio` with an argument vector, no shell, and drains stderr concurrently into a bounded diagnostic buffer. One child per evaluation. Each side has one serialized writer and an independent reader. Flush each frame. Rust stdout contains protocol frames only.

### Normal exchange

The sample shows a separate one-case output-only dataset at `/tmp/status.jsonl`. It contains one `eq` check named `reply` for `/output/status` equal to `"completed"`. The UUIDs are illustrative. First frame comes from Rust. Lines 2 and 5 come from Python.

```jsonl
{"v":1,"type":"hello","engine_version":"0.1.0"}
{"v":1,"type":"start","dataset":"/tmp/status.jsonl","history":"/tmp/history.sqlite3","concurrency":8,"timeout_ms":30000,"record":"summary","has_observer":false,"failed_from":null,"sdk_version":"0.1.0","langgraph_version":"1.1.0"}
{"v":1,"type":"started","run_id":"00000000-0000-4000-8000-000000000001","selected":1}
{"v":1,"type":"execute","task_id":"00000000-0000-4000-8000-000000000002","case_id":"status-1","input":{"approved":true},"timeout_ms":30000}
{"v":1,"type":"result","task_id":"00000000-0000-4000-8000-000000000002","evidence":{"output":{"status":"completed"},"state":null,"tools":[],"metrics":{"model_calls":0,"input_tokens":0,"output_tokens":0}}}
{"v":1,"type":"case_finished","case":{"id":"status-1","status":"passed","duration_ms":12,"checks":[{"id":"reply","passed":true,"reason":"ok"}],"error":null,"metrics":{"model_calls":0,"input_tokens":0,"output_tokens":0}}}
{"v":1,"type":"finished","summary":{"v":1,"run_id":"00000000-0000-4000-8000-000000000001","mode":"live","status":"completed","selected":1,"passed":1,"failed":0,"errors":0,"cancelled":0,"duration_ms":18,"model_calls":0,"input_tokens":0,"output_tokens":0,"exit_code":0}}
```

### Other frames

| Direction | `type` | Additional required fields |
| --- | --- | --- |
| Python → Rust | `error` | `task_id`, `code` from section 6. Terminal response instead of `result`. |
| Python → Rust | `cancel_run` | `reason` equal to `interrupt` or `caller_cancelled` |
| Rust → Python | `cancel_task` | `task_id`, `reason` equal to `timeout` or `shutdown` |
| Python → Rust | `cancelled` | `task_id` after the local task has stopped |
| Rust → Python | `fatal` | `error` object as in section 2, e.g. `protocol_error`, `storage_error` or `invalid_dataset`. Terminal, no `finished`. |

- All frames include `v: 1` and `type`. No silent negotiation. Reject unknown fields, wrong direction, wrong phase, unknown IDs, duplicate normal replies and invalid types. Apply bounded UTF-8 JSON parsing in both directions. Frames are at most 1 MiB including newline. Python checks the serialized size before writing. If evidence exceeds the limit, send a small `evidence_too_large` error. Set subprocess stream reader limits accordingly.
- Give the child 5 seconds to send `hello`, then up to 30 seconds for preflight after `start`. Distinguish startup, case and shutdown deadlines. After `finished` close stdin, drain and reap the process. Match its exit code to the summary. Exit without a terminal frame, a truncated final line or an inconsistent count fails the run. No implicit success on EOF.
- Multiple `execute` frames may be outstanding. Match by freshly generated `task_id`, never line order. Rust persists each case before `case_finished`. The SDK collects one per selected case and sorts by dataset order using dispatch order. For selection, Rust dispatches selected rows in source order. Send a compact summary at the end to avoid one enormous frame.
- Bound protocol queues by count and bytes. Start with a writer queue of 8 frames per direction. Keep a single reader active while writes await backpressure. Avoid blocking the Tokio runtime with SQLite or line-oriented blocking stdin reads that prevent process shutdown.

## 6. LangGraph adapter

Implement `aevaluate` around an async subprocess and a task registry. The transport loop must remain responsive while graphs run. Each `execute` creates one task. Never enqueue all dataset rows as Python tasks. The SDK enforces the negotiated cap defensively.

1. Build a fresh invocation context with `run_id`, `case_id`, `task_id` and `thread_id`. Use the task UUID as the thread ID. Make the same ID available to the graph through `configurable.thread_id` and to the observer through `ctx.thread_id`. No IDs reused across cases or runs.
2. Copy rather than mutate caller config, nested configurable/metadata dictionaries, tags and callback list. Preserve client objects by reference. Reject conflicting `thread_id`, `checkpoint_id` and `checkpoint_ns` settings and unsupported callback manager objects with a clear error. Support a list of existing handlers. Append one fresh recorder per task. Keep caller metadata but reserve the `agentbench_` prefix. Never serialize the config.
3. Invoke once with `await agent.ainvoke(input_data, config=case_config, version="v1")`. Use the async graph interface even for the sync SDK. Respect the caller's recursion limit. Never invoke a second time to retrieve trace data.
4. Check for nonempty `__interrupt__` before projection. Return `graph_interrupted`. Never auto-resume or infer approval. An expected “pending approval” test in this milestone must return a normal explicit pending state. Support scripted interrupt/resume later.
5. Default projection accepts a JSON object. For a LangChain `messages` list, convert BaseMessage entries to `{"type": ..., "content": ...}` with JSON-safe content, dropping provider metadata. A custom projector receives the raw result instead. Require a JSON object after projection. Reject unsupported values and nonfinite numbers. Never use `str(obj)` as a fallback.
6. If supplied, await `observe(ctx)` once after completion to read an independent snapshot. Do not pass expected answers. Require a JSON object. If the observer fails, mark a case error. Never silently substitute model output for observed state. Without an observer, `state` is null.
7. Freeze tool and model observations and emit one terminal response. Clean up per-case listeners and tasks in `finally`. Keep fault messages to stable codes. No exception text, raw tool payloads, access tokens, graph config or provider responses on the wire as diagnostics.

**Callback recording.** Use the public langchain-core handler API. Pair tool start/end/error by callback run ID, not tool name. Store name and `ok` or `error` in start order. Count attempts even if the tool fails. Capture no arguments or results. Handle concurrent callbacks safely with short protected updates. A tool request in an AI message alone does not count. A plain Python function with no callbacks is invisible. Use an observer for consequential effects.

Count unique observed chat/LLM starts by callback run ID. On model completion read normalized AI message `usage_metadata` once per call. A failed call, ambiguous generations or absent usage makes the affected token total unknown (null). Sum known nonnegative input/output tokens independently. With zero observed calls report zero **observed** tokens. Document that uninstrumented SDK calls cannot be measured. Do not convert tokens to money without a price table. Treat broken callback pairing as `trace_error`.

**Error codes.** `graph_error`, `graph_interrupted`, `projection_error`, `observer_error`, `trace_error`, `evidence_too_large` and `timeout` are case errors. A malformed transport frame is a run failure. Keep caller cancellation distinct from graph exceptions. No retries of graph calls, tools or observers. Side effects may already have occurred.

### Example fixture implementation

Build a real compiled `StateGraph` with an async node. Define typed state fields `amount`, `currency`, `approved`, `status` and `message`. Use a fresh in-memory test ledger keyed by the injected thread ID. Pass runtime config through to any nested LangChain tool calls. Bind only fake tools. The graph returns status and message. Only the observer reads committed ledger data for scoring.

- The approved branch appends `approval_received` then writes a transfer, appending `transfer_written` on each write. `graph` deliberately writes twice. `fixed_graph` writes once. Both return the same status and message.
- The pending branch returns `pending_approval` and writes nothing. The observer returns empty arrays for that case. Reset all fixture data between tests and release snapshots after reading. Never connect this example to real accounts.
- Include a test where a tool returns success without committing a write. The approved case must fail. Include another where the agent says “declined” on a valid approval. This protects against an agent that avoids all risk by refusing every task.

## 7. Scheduling, deadlines and termination

Rust owns one ordered pending queue, an in-flight map keyed by task UUID, and terminal counters. Use monotonic time for durations and UTC for history timestamps.

1. Validate config, file, selection and history schema. Create the run and its selected case rows in one transaction. Emit `started`.
2. Dispatch in dataset order while free slots exist. Start the per-case deadline on dispatch to the transport, not during pending queue time. A slot covers the whole invocation, projection and observation. Inner graph fan-out and provider rate limits are separate concerns.
3. On receipt of a valid response before the deadline, stop its timer, score in Rust, persist changes atomically and emit `case_finished`. Dispatch the next pending case. A failed assertion or ordinary case error does not stop siblings.
4. On deadline, send `cancel_task` and request Python task cancellation. Python also uses a local async timeout. Whichever valid terminal event Rust processes first wins, with deadline taking precedence at equality. After a timeout, discard late evidence. Accept a racing terminal reply as confirmation the task stopped. Count the case once as `error/timeout`. Do not reuse its slot until stopped.
5. If cancellation is unacknowledged after 2 seconds, abort the run, cancel remaining tasks and mark unfinished cases cancelled. A blocked sync node or external API may ignore cancellation. Do not promise rollback or hard isolation. Never retry automatically. An unresponsive Python event loop may require an outer CI process timeout.
6. On caller cancellation or Ctrl-C, stop scheduling, signal both sides, drain for at most 2 seconds then terminate and reap the child, escalating to kill if needed. On broken pipe, malformed frames, writer failure or child death, cancel outstanding work and surface an infrastructure error. Fail closed on a full disk.
7. Persist terminal state before `finished`. Use `completed` when all selected cases settled normally, even if checks failed. Use `cancelled` for user interruption and `aborted` for fatal failures. On abrupt death incomplete rows remain `running` and must be excluded from finished history. Never rewrite another active run.

For large suites, avoid retaining raw results after scoring. Limit outstanding data via queues. Document memory scaling with validated file size, concurrency, maximum evidence size and compact report size.

## 8. SQLite history and offline rescore

The engine owns its schema. Use `PRAGMA user_version`, forward-only transactional migrations, foreign keys per connection, WAL on local disk and a bounded busy timeout. Reject newer schemas. Use bound parameters and a dedicated writer per process. Never hold a write transaction across a graph call.

| Table | Columns and keys |
| --- | --- |
| `runs` | `id TEXT PRIMARY KEY`, nullable `parent_id` FK to runs, `mode`, `status`, `dataset_digest`, `record`, `engine_version`, nullable `sdk_version` and `langgraph_version`, `started_at`, nullable `finished_at`, `selected`, nullable `summary_json` |
| `cases` | `run_id` FK, `case_id`, `ordinal`, `input_digest`, `status`, nullable `duration_ms`, `checks_json`, `metrics_json`, `error_code`. Primary key `(run_id, case_id)`, unique `(run_id, ordinal)` |
| `evidence` | `run_id`, `case_id`, `schema_version`, `payload_json`. Composite primary key and matching FK to cases |

Index `cases(run_id,status,ordinal)` and `runs(status,started_at,id)`. Store validated JSON text. `checks_json` holds result codes and allowed counts only. Live cases transition `pending → running → passed | failed | error`. Pending and running cases may become cancelled. Commit evidence and terminal case state together. Finalize run totals once. Use guarded updates and require exactly one affected row.

**Input identity.** Hash the Rust serialization of validated input with SHA-256, recursively sorted object keys and compact UTF-8 JSON. Preserve array order and numeric types. Version this representation alongside the schema. Compute both sides in Rust. Digests are for matching and must not be treated as anonymization.

**Fresh rerun.** `--failed RUN_ID` selects failed and errored IDs from a completed live parent in the same history file. Match IDs and input digests against the new dataset. Require every selected ID to exist unchanged. Allow revised checks. Ignore unrelated rows. Unknown, incomplete, empty or incompatible selections exit 2 with zero invocations. Store a new live run with parent ID. Its denominator covers only the selected subset.

**Offline rescore.** Require a completed evidence-recorded live parent, identical selected ID set and input digests, and compatible evidence for every row. Allow changed checks, ordering and tags. Reject missing evidence, original execution errors, changed input or a new state requirement with no recorded state before creating a run. Read evidence one case at a time. Write a new `rescore` child with summary-only results. Keep the parent immutable. Never import the graph or silently execute a cache miss. Score against the original metrics but report **zero new calls and tokens** in the summary. Label duration as scoring time.

**Privacy.** Use private directories and restrictive files where supported. Summary history excludes input, output, tool payloads, state, free-form errors and secrets. Keep identifying data out of IDs and names. Opt-in evidence may persist sensitive data as plaintext, including in SQLite journals. Document deletion of the dedicated history directory with all processes stopped. Never upload history or real datasets in CI. No AgentBench telemetry. The user's graph, callbacks and external tracing remain under their control. Python code runs with caller privileges. Use only fakes or approved isolated endpoints.

## 9. Report and release gate

`RunReport` is the flattened `finished.summary` from section 5 plus `cases` in source order. Each entry matches `case_finished.case`. Failed assertions return all check results. Errors and cancellations have no checks, a stable `error` code and null metrics where unavailable. The report never contains raw evidence.

- On completion `selected = passed + failed + errors` and `cancelled = 0`. For interrupted runs include cancelled in the sum when finalization is possible. Partial results never pass CI.
- Pass rate is `passed / selected`. Display one decimal percent. Keep integer counts canonical. SDK and CLI share the Rust verdict.
- Live case duration is dispatch to response or deadline. Run duration is wall time from accepted start to finalization. Never sum concurrent durations for throughput. Use zero for sub-millisecond work. Unknown aggregate usage stays null when any selected live case lacks that metric.
- Expected human output for the deliberate duplicate follows. UUID and duration vary.

```text
Run 00000000-0000-4000-8000-000000000001   live   2 cases   18 ms
FAIL  approved-001  once  mismatch  expected count 1  actual count 2
PASS  pending-001
1 passed   1 failed   0 errors   50.0% passed   exit 1
```

## 10. Test plan

Use real Rust tests, pytest, a compiled LangGraph graph and the built executable. Fixtures must run offline after dependency installation. Use fake peers only for deterministic scheduling tests and transport faults.

| Layer | Required coverage |
| --- | --- |
| Dataset | CRLF, blank lines, duplicate nested keys, malformed last row, duplicate IDs, oversized/deep input, bad operator/operand, empty selection. Invalid last row triggers zero graph calls. |
| Scoring | Golden duplicate, null vs absent, string vs number, booleans, escaped pointers, array bounds, exact integer amounts, repeated ordered events, count zero, limits at equality, no short-circuit. |
| Protocol | Fragmented and coalesced frames, oversized unterminated input, wrong version, unknown/duplicate task ID, malformed result, EOF. No hangs or double counting. |
| Scheduler | Use barriers and a test clock. With eight ready cases and cap four, four start before the first completes and peak stays at four. Reverse completion preserves report order. Cover timeout races and stalled cancellation. |
| SQLite | Initialize, reopen, newer schema, rollback, interrupted run, two writers, opt-in evidence, immutable parent and selection errors. Check summary storage and engine diagnostics for a sentinel secret. |
| SDK | Sync and async entry points, active loop misuse, conflicting config, preserved callbacks, typed messages, invalid outputs, lost child, noisy stderr, graph prints in JSON CLI, cancellation and cleanup. |
| LangGraph | Two concurrent cases with a real in-memory checkpointer never share history. Cover real tool callbacks, nested calls, handled errors, missing usage, true interrupt, failing observer and identical replies with different ledger effects. |
| End to end | Duplicate gives one pass and one failure, exit 1. Fixed failed-only run executes once and passes. Full fixed run passes twice. Change `once` to expect two in an explicitly test-only revised fixture, rescore the faulty recorded run and verify two passes with zero invocations. |

Never relax the production rule to fix a failing graph. Use disposable fixtures. Assert no lingering engine child after failures. Normalize timing and UUIDs only when comparing golden files.

## 11. Benchmark plan

Commit a repeatable release-mode benchmark and record CPU, OS, versions, settings and dataset digest. Use one warmup and five measured runs, then report medians and ranges. Keep timing thresholds out of shared-runner CI.

1. **Pure scoring.** Score 10,000 in-memory evidence documents with six checks each. Report checks per second separately from parsing and persistence.
2. **Transport and scheduling.** Run 1,000 synthetic cases through an async graph with a fixed 20 ms async delay. Compare concurrency 1, 8 and 50. Report wall time, cases/second, p50/p95 case duration, peak active cases and peak memory. Repeat for summary and evidence recording.
3. **Avoided work.** Seed 50 deterministic failures in 1,000 cases. A failed-only run must execute 50 graphs. Rescoring recorded evidence after changing only a check must execute zero. Verify verdicts against fresh deterministic execution.
4. **Provider comparison, later and opt-in.** Hold dataset, graph, prompts, model, concurrency, rate limits, instrumentation and quality threshold fixed. Separate graph calls, judge calls, tokens, retries and actual billed cost. Report cost per correct outcome only when pricing is known and at least one case passed.

**10× faster and 50% cheaper are hypotheses.** Avoiding judges leaves graph calls in place. Reducing 8,000 calls to 5,300 saves 33.75% by count. Monetary savings depend on the calls removed.

## 12. Build and CI

After implementation, run from the project root. Keep existing Laravel and frontend jobs. Add a separate engine and SDK job without PostgreSQL or Redis. Explicitly select the engine package because the workspace default is the root app.

```bash
cargo fmt --all -- --check
cargo clippy -p agentbench-engine --all-targets --locked -- -D warnings
cargo test -p agentbench-engine --locked
cargo build -p agentbench-engine --release --locked
export AGENTBENCH_ENGINE="$PWD/target/release/agentbench-engine"
uv sync --project sdk/python --frozen --all-groups
uv run --project sdk/python --frozen pytest sdk/python/tests
uv run --project sdk/python --frozen ruff check sdk/python
uv run --project sdk/python --frozen mypy sdk/python/src
export PYTHONPATH="$PWD"
uv run --project sdk/python --frozen agentbench validate examples/fintech/cases.jsonl
uv run --project sdk/python --frozen agentbench run examples/fintech/cases.jsonl \
  --agent examples.fintech.graph:fixed_graph \
  --observe examples.fintech.graph:observe_ledger --json
```

Generate lockfiles during development before locked commands. Honor any custom Cargo target directory. Include pytest, pytest-asyncio, Ruff and mypy in development dependencies. Add a clean-environment wheel install smoke test. Also run existing root `cargo test` and `cargo clippy --all-targets -- -D warnings` with the isolated test database as in `.github/workflows/ci.yml`. Never point tests at a live database.

## 13. Delivery checklist for the coding agent

Keep each step independently testable. Stop after this milestone.

- [ ] **A · Contract and scorer.** Add the workspace member, shared fixtures, strict parser, pure assertions and `validate`. Prove the duplicate example fails only the count check.
- [ ] **B · Runner.** Implement the state machine, protocol, bounded dispatch, error handling and summaries. Exercise a controllable peer with out-of-order results before attaching LangGraph.
- [ ] **C · Persistence.** Add SQLite migrations, transactions, evidence opt-in, failed selection and rescore. Verify interrupted parents never qualify.
- [ ] **D · SDK.** Implement Python packaging, typed API, subprocess lifecycle, compiled graph adapter, observer and CLI. Run the synthetic example end to end.
- [ ] **E · Release evidence.** Add the CI matrix, wheel smoke test, benchmarks and a short quickstart covering install, failure, fix, rescore and retention. Record actual test and benchmark outputs with limitations.

**Done when** a developer can build locally, run without credentials or a server, reproduce the single duplicate failure, fix it, run just that case, get a green full run and independently rescore recorded evidence. Existing application checks must remain green. Report changed paths, commands run and results. Do not publish packages, deploy services or run paid evaluations.

## 14. Reference points

Use the local lockfile and installed framework documentation for the application. Verify adapter behavior against the pinned Python versions in integration tests.

- [Cargo workspaces and default members](https://doc.rust-lang.org/cargo/reference/workspaces.html)
- [LangGraph async invocation](https://reference.langchain.com/python/langgraph/pregel/main/Pregel/ainvoke) and [interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)
- [LangGraph checkpoint threads](https://docs.langchain.com/oss/python/langgraph/persistence) and [RunnableConfig](https://reference.langchain.com/python/langchain-core/runnables/config/RunnableConfig)
- [LangChain callback handlers](https://reference.langchain.com/python/langchain-core/callbacks/base/BaseCallbackHandler) and [usage metadata](https://reference.langchain.com/python/langchain-core/messages/ai/UsageMetadata)
