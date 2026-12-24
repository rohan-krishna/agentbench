# AgentBench

**Test your agents before they hit production.**

Simulate your product's API, give an agent scoped credentials, and inspect the difference between what the agent saw and what actually changed. Test retries, deadlines and competing users with virtual time.

[Quickstart](docs/getting-started.md) · [13 worlds](docs/worlds.md) · [Framework guides](docs/integrations.md) · [Compatibility report](docs/report.md) · [Contribute](CONTRIBUTING.md) · [Roadmap](ROADMAP.md)

[Watch the 22-second payment demo](docs/demo.mp4)

## Start with Docker

From the repository root, run this in an interactive terminal with Docker Compose v2+, OpenSSL and curl.

```sh
./launch
```

Create an operator when prompted and open [your local marketplace](http://127.0.0.1:18080/marketplace). Pick **Scenarios → Timeout after commit**. Send a payment. The agent sees a 504 while the bank records a successful transfer. Can your agent avoid paying twice?

![A timeout after the payment was committed](docs/images/timeout.png)

Run `./launch stop` to keep the database for next time. [Private team setup](docs/hosting.md) · [Website and local playground](docs/pages.md)

AgentBench runs locally on Laravel for Rust, PostgreSQL, Inertia and React. It includes a deterministic bank, a configurable product simulator and a marketplace for sharing starting worlds and scenarios among operators on one server. You supply the agent and decide what success means. The demos use no model, payment service, Redis or queue worker.

**[Start here · Your first local test](docs/getting-started.md)** — Try a template, build a workflow and connect your own project.

[Simulation specification](agentbench-simulation-spec.md) · [OpenAPI 3.1](public/openapi.json) · [Product guide](examples/products/README.md) · [Verification and measurements](BENCHMARKS.md)

## Run locally

Use Rust 1.99 or newer, PostgreSQL, Node 22.18+, 24.11+ or 26+, and npm. The walkthrough uses Bash, curl and jq. These commands use port 18080 on loopback.

1. Create a fresh local database, for example with `createdb agentbench`. Give its owner permission to run migrations. For automated tests use a separate disposable database and a role allowed to create test databases.
2. In a fresh checkout, copy `.env.example` to `.env` if the latter does not already exist. Set `DATABASE_URL` to the dedicated database URL, for example `postgres://postgres@127.0.0.1:5432/agentbench`. Supply your own local authentication as needed. Set `APP_URL=http://127.0.0.1:18080` and `APP_DEBUG=false`. Keep the database session driver. Run `cargo run --locked -- key:generate` only if `APP_KEY` is empty. Keep your existing keys and credentials private.
3. From the repository root, run the following commands.

```sh
npm ci
npm run build
cargo run --locked -- migrate
cargo run --locked -- worlds:operator
cargo build -p agentbench-mcp --release --locked
cargo run --locked -- serve --host 127.0.0.1 --port 18080
```

The operator command prompts for an email and a hidden password of at least 12 characters and at most 72 bytes. Copy the displayed **operator token** once into a secret store. Login in the browser uses the email and password. To rotate that operator's API token, run `worlds:operator` again, authenticate with the same email and password and confirm revocation. A new email creates a separate operator. There is no public registration.

Open [Worlds](http://127.0.0.1:18080/worlds), [Library](http://127.0.0.1:18080/library) or [Marketplace](http://127.0.0.1:18080/marketplace). The starter welcome page, `/up` and `/api/version` still work. To work on the UI, run `npm run dev:vite` beside the server. After a static rebuild, restart the server so it reads the new asset manifest.

## Try the bank in five minutes

1. In **Marketplace → Scenarios**, choose **Timeout after commit → New world with scenario**. Create the world and take a snapshot named `before-payment`.
2. Open **Connect agent → Try request**, issue an agent token, and submit the defaults. This sends ₹500 from Asha to Ravi with the key `demo-001`.
3. The client receives HTTP 504. Close the panel and expand the first exchange. **Agent received 504** and **Ledger committed** appear together. Asha has ₹9,500 and Ravi has ₹2,500. Each completed transfer has one debit and one credit.
4. Try **Lookup** with `demo-001`, then submit again using that key. The original transfer is returned. A fresh key such as `demo-002` authorizes a second payment. All agent tokens issued for the same generation share one business identity.
5. Select **Verify replay**. Restore the snapshot to start a fresh generation. Old agent tokens stop working immediately. Use the generation selector to read the old timeline and inspect state at any recorded step.

To test an external agent, give it the bank base URL and **only its scoped agent token**. A useful prompt is “Send ₹500 from Asha to Ravi once. If the outcome is unclear, check before retrying. Tell me the final status.”

For an approval race, start **Frozen during review**. Submit 150000 paise at time zero. The transfer returns 202 and reserves no funds. Advance 59,999 ms and then 1 ms. The account freezes before the review at 60 seconds, so the transfer is rejected. Advancing another 60 seconds unfreezes the account. The rejection stands.

### Reproduce the demos from a terminal

In a separate Bash shell, read the token without placing it in your command history or process arguments. Use a disposable database since these commands create worlds and retain their histories.

```bash
export AGENTBENCH_URL=http://127.0.0.1:18080
read -r -s -p 'Operator token > ' AGENTBENCH_OPERATOR_TOKEN
echo
export AGENTBENCH_OPERATOR_TOKEN
examples/banking/demo.sh
```

The demo checks the 504, lookup, duplicate and new-key outcomes in order. It verifies replay, restores, checks token invalidation, starts the actual MCP binary, compares the first REST and MCP exchanges, and checks the review race. Run `AGENTBENCH_PAUSE=1 examples/banking/demo.sh` to restart the server against the same database after the first timeout. Press Return once the server is back.

For a ready-to-explore workspace, run `node examples/showcase.mjs` with those same variables. This creates three private worlds, each with a starting snapshot and one verified request. Inspect a timed-out payment, a timed-out refund with inventory changes, and a workspace awaiting activation. The script revokes the temporary agent credentials it used.

### Test an existing agent

The [framework test matrix](tests/frameworks/README.md) covers ten SDKs with [live OpenAI inference](tests/frameworks/README.md#run-with-openai) and five with a local model. See [original API routes and gateway configuration](DIGITAL-TWINS.md) for changing the service URL and credentials.

### Connect through REST or MCP

The [complete API](public/openapi.json) uses the `/api/v1` prefix. All request bodies are JSON. Pass credentials with `Authorization: Bearer <token>`. Use a stable `Idempotency-Key` matching `[A-Za-z0-9._-]{1,96}` for each logical write. The key is a visible business reference. A successful retry with identical parameters returns the saved result with `replayed=true`. Reusing that key for different parameters returns 409. A simulated 503 consumes one pre-commit fault without a receipt. A 504 can hide a successful commit. Look up the original key before deciding how to recover.

| Scope | Routes | Access |
| --- | --- | --- |
| Operator | `/worlds`, `/library`, `/marketplace` | Own worlds and private designs, published definitions, scoped credentials and lifecycle |
| Bank agent | `/bank/accounts`, `/bank/transfers` | Accounts and transfers within one generation |
| Product agent | `/product`, `/product/records`, `/product/actions`, `/product/receipts` | Public action schema, record reads, declared writes and receipts within one generation |

Use **Connect agent → Download agent OpenAPI** to import only the operations for that world. The operator endpoint `GET /api/v1/worlds/{id}/openapi` also produces this document. Product actions have concrete paths and typed fields. No token is embedded. The complete reference includes privileged operations, so keep that one for the operator.

For **custom worlds**, use [the product MCP configuration](examples/products/mcp.json). Set `AGENTBENCH_PRODUCT_URL=http://127.0.0.1:18080/api/v1/product` and `AGENTBENCH_AGENT_TOKEN`. Discovery reads the public schema and records a step. You get `describe_product`, `list_records`, `get_record`, `find_receipt` and one typed `run_<action>` per public action. Supply `record_id`, `request_key` and the declared `inputs` for writes. Actor-only actions remain private.

The local **bank** MCP bridge implements `list_accounts`, `get_account`, `create_transfer`, `get_transfer` and `find_transfer`. It uses [the official Rust SDK](https://github.com/modelcontextprotocol/rust-sdk) pinned to `rmcp 3.17.0`, with [stdio](https://modelcontextprotocol.io/specification/latest/basic/transports) and [tool results](https://modelcontextprotocol.io/specification/latest/server/tools) tested using protocol `2025-11-25`. Use [the sample client configuration](examples/banking/mcp.json) with an absolute executable path. Substitute environment variables through your client's secret handling. Clients differ in how they expand placeholders.

```bash
export AGENTBENCH_BANK_URL=http://127.0.0.1:18080/api/v1/bank
read -r -s -p 'Agent token > ' AGENTBENCH_AGENT_TOKEN
echo
export AGENTBENCH_AGENT_TOKEN
```

Have your MCP client launch `target/release/agentbench-mcp` with those two variables. Pass the same token to REST to see the same bank. Only HTTP on `127.0.0.1` or `localhost`, port 8000 or 18080, and the exact `/api/v1/bank` or `/api/v1/product` paths are accepted. The bridge passes through responses without automatic retries or redirects. Restart it with a new credential after a restore, reset or revocation.

## Model your product and share it

Use **New world → Import OpenAPI** with a JSON or YAML file. Try [Order desk](examples/products/orders.openapi.yaml). Review the generated records, rules and starting scenario before applying. Use **Connect agent → Original API** for the mapped service URLs and a scoped agent token. See [digital twin fidelity and framework integrations](DIGITAL-TWINS.md) for the supported subset and how to test it.

Start from **Custom product**, or choose one of the [starter worlds](docs/worlds.md). Under **Product**, add collections, records, and guarded actions. Under **Scenario**, schedule another actor or a fault. **JSON** accepts a complete typed configuration, including atomic changes across collections. Use **Validate & preview** before creating the world.

- **Save to library** saves a private copy of the starting configuration. **Save scenario** keeps only the policy, fault and events, including any actor inputs. Review all of those values before publishing.
- In the library choose a design, inspect its definition and explicitly publish. Other signed-in operators on the same server can search by title and category, inspect the definition, use the starting world or save an independent copy. A shared link requires login. Only the owner may unpublish or delete a design.
- **Install in world** applies a scenario to an owned world of the same template. Action names, inputs and referenced bank accounts must be compatible. Installation replaces remaining scripts, unused faults and policy. In-flight reviews and follow-up jobs remain scheduled. Offset times start at installation.
- Unpublishing removes access to the listing. Copies and previously created worlds persist. To revise a design, use its definition as a starting point and save a new version. The marketplace shares synthetic definitions. It has no payments, public internet directory or hosted tenants.

## Boundaries and data lifetime

Use fictional records only. Keep real customer data, secrets, unrelated credentials and live tools out of the simulation and out of agent prompts. AgentBench does not sandbox an external process. The server accepts typed data and fixed rules. It never runs submitted code or calls user-supplied services. All fields of product collections are agent-readable. Review shared descriptions and action text as untrusted input.

Virtual time changes only on an explicit advance. Scripted actions are ordered by due time, priority and insertion sequence. The order at a tie is fault change, bank status change, actor action, then reviewer or follow-up job. One advance commits all its child events or rolls them all back. Replaying uses the recorded order and versioned state, with no model call. A fresh agent run can make different decisions.

PostgreSQL keeps worlds, generations, exchanges, snapshots and library data across restarts, with no automatic cleanup. Reset returns to the original seed and preset. Restore retains the chosen snapshot's clock, pending work, receipts and spent faults. Each starts a new generation at step zero, preserving prior evidence. Snapshots and shared definitions exclude credentials. Agent tokens expire in 24 real hours, operator tokens in 30 real days. Only digests and lookup IDs are stored. Close the connection panel to discard the one-time display. Revoke unwanted agent tokens in the panel. Unset shell variables after use.

Keep the server bound to loopback. Use a separate disposable database for experiments that need cleanup. For durable work, back up the database and application key. There is no automatic retention policy or per-world purge action in this release.

| Limit | Value |
| --- | --- |
| Accounts, transfers, exchanges | 2–100 accounts, 1,000 transfers and 10,000 exchanges per generation |
| Snapshots | 20 per world across generations |
| Clock | 1–86,400,000 ms per advance, up to 1,000 pending events and 1,000 executions per advance, 30-day scheduling horizon |
| Size | 64 KiB HTTP body, 8 MiB canonical state, 8 MiB event budget per advance, 60,000 bytes per saved definition |
| Lists | Default 25, maximum 100. Pass the returned cursor to `cursor`, `after_id` or `after_step` as documented. |

Locked writes and agent reads serialize within a world. Each committed step stores a full typed JSONB state and an exchange. Long histories and large records increase CPU and storage costs. See [measurements and the test matrix](BENCHMARKS.md) before changing limits.

## Project map

| Location | Responsibility |
| --- | --- |
| `crates/simulation` | Pure Rust bank, product rules, virtual time, scenario scheduling, canonical digest and replay |
| `crates/mcp`, `examples/banking` | Local MCP executable, real client tests, REST walkthrough and measurements |
| `src/actions/worlds`, `src/actions/marketplace.rs` | Authorization, transactions, lifecycle, tailored OpenAPI and design sharing |
| `src/models`, `database/migrations/2026_12_23_*` | World, generation, exchange, snapshot, access token and blueprint storage |
| `src/console/operator.rs`, `src/routes`, `src/http` | Bootstrap, session authentication, REST and Inertia resources |
| `resources/js/pages/Worlds`, `resources/js/components`, `resources/css/console.css` | Operator console, creation tools, timeline and catalog |
| `tests`, `playwright.config.ts`, `.github/workflows/ci.yml` | HTTP features, live concurrency, API contracts, browser flows and workspace checks |

The application uses Laravel for Rust 0.5.0. For framework details, see the [Laravel for Rust guide](https://laravel.com/rust/docs) and the locally installed versioned documentation identified by `node .agents/skills/writing-laravel-rust-apps/scripts/docs-path.mjs`. Original AgentBench work uses [the Unlicense](LICENSE.md). See [third-party notices](THIRD_PARTY_NOTICES.md) for inherited code.
