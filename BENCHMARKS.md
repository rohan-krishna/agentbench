# AgentBench verification and measurements

Local measurements from 23 December 2026. These observations describe a short synthetic run on one machine. Use a workload representative of your own product before setting a throughput or latency target.

## Setup

Apple M5, 10 CPU cores, 24 GiB memory, macOS 27.2.1, Rust 1.100.1, Node 26.13.1 and PostgreSQL 18.4. The server and client ran on the same host over loopback. The server and kernel were compiled in the default Cargo release profile with the root lockfile. Database activity used a dedicated local PostgreSQL cluster. No model calls, external tools or paid services were involved.

Each bank started from seed 42, a normal scenario and either 2 or 100 accounts. Each world received 100 immediate payments of 100 paise from `acct_001` to `acct_002` with distinct request keys. The canonical JSON state for 2 accounts grew from 668 to 65,168 bytes. With 100 accounts it grew from 19,167 to 83,667 bytes. Those sizes exclude exchange logs, indexes, snapshots and PostgreSQL storage overhead.

Times are elapsed milliseconds. Percentiles use the nearest rank. Throughput is completed operations divided by elapsed wall time. A replay operation verifies a whole 100-exchange history. Latency and throughput come from the same sample. There is no discarded warm-up.

## Kernel

[The Rust harness](crates/simulation/examples/measure.rs) runs one synchronous loop, alternating between independent in-memory worlds. Each row measures 500 seeds, 100 commands per world and 30 full replays. Commands include the state copy, application, size check, digest and creation of the exchange. Replays include cloning the starting state and comparing each outcome.

| Accounts | Worlds | Operation | Count | p50 ms | p95 ms | Ops/s |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 2 | 1 | Seed | 500 | 0.0036 | 0.0070 | 256,087.5 |
| 2 | 1 | Command | 100 | 0.1526 | 0.2198 | 7,234.1 |
| 2 | 1 | Replay | 30 | 6.7161 | 11.2284 | 138.0 |
| 2 | 10 | Seed | 500 | 0.0011 | 0.0012 | 874,890.6 |
| 2 | 10 | Command | 1,000 | 0.0667 | 0.1199 | 15,116.0 |
| 2 | 10 | Replay | 30 | 6.6263 | 6.8226 | 150.7 |
| 100 | 1 | Seed | 500 | 0.0573 | 0.0620 | 17,257.2 |
| 100 | 1 | Command | 100 | 0.1027 | 0.1560 | 9,708.3 |
| 100 | 1 | Replay | 30 | 10.4421 | 10.5648 | 95.8 |
| 100 | 10 | Seed | 500 | 0.0558 | 0.0603 | 17,741.4 |
| 100 | 10 | Command | 1,000 | 0.1024 | 0.1581 | 9,703.7 |
| 100 | 10 | Replay | 30 | 10.4601 | 10.7743 | 95.5 |

The kernel harness is serial even in the ten-world case. Very short seed and command timings are sensitive to cold caches, CPU frequency and scheduling.

## HTTP with PostgreSQL

[The HTTP harness](examples/banking/measure.mjs) creates fresh worlds and issues their credentials before timing. Each client issues one request at a time. The single-world contention case sends ten concurrent streams to the same world. With ten worlds, each client targets its own world. The verification phase uses one client per world and makes 20 verification requests total in each case. Its figures include reading the captured generation, replaying the ordered exchanges in bounded batches and comparing the final state and digest.

| Accounts | Worlds | Write clients | Writes | Transfer p50 ms | Transfer p95 ms | Transfers/s | Replay p50 ms | Replay p95 ms | Replays/s |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 1 | 1 | 100 | 2.57 | 3.54 | 386.4 | 8.32 | 9.22 | 117.1 |
| 2 | 1 | 10 | 100 | 19.70 | 26.85 | 461.4 | 8.31 | 8.73 | 119.7 |
| 2 | 10 | 10 | 1,000 | 4.68 | 8.54 | 1,978.3 | 13.58 | 15.54 | 675.7 |
| 100 | 1 | 1 | 100 | 2.98 | 8.90 | 249.4 | 13.16 | 15.20 | 73.9 |
| 100 | 1 | 10 | 100 | 31.05 | 39.77 | 304.1 | 12.33 | 12.85 | 80.4 |
| 100 | 10 | 10 | 1,000 | 7.75 | 12.28 | 1,228.5 | 20.47 | 23.41 | 443.7 |

With ten clients and two accounts, p95 transfer latency was 26.85 ms against one shared world and 8.54 ms across ten independent worlds. Writers serialize under a PostgreSQL row lock for each world. Every agent read and write records an exchange, verifies and rewrites the bounded current state, and updates the world summary. The state grows with transfers and receipts. These runs do not measure a full 10,000-step generation, complex products, remote databases or distributed execution.

### Reproduce

Use [the setup guide](README.md) with a disposable database. Run the kernel directly, then start the release server.

```sh
cargo run --release -p agentbench-simulation --example measure --locked
cargo run --release --locked -- serve --host 127.0.0.1 --port 18080
```

In another shell use the guide's operator token instructions and run `node examples/banking/measure.mjs`. This creates 24 persistent test worlds and 2,400 exchanges.

## Verification

Point `DATABASE_URL` at an isolated test database. Laravel's `refresh_database` creates per-test databases from the migrations. Use a role with permission to create them. Avoid a developer's active database. Commands run from the workspace root.

```sh
cargo fmt --all -- --check
cargo test -p agentbench-simulation --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build -p agentbench-mcp --release --locked
cargo build --locked
npm ci
npm run types:check
npm run check
npm run build
```

The normal test suite starts the MCP subprocess for discovery. The client test requiring a running server is marked ignored there and is run separately during acceptance. With `expect`, `openssl`, `curl`, `jq` and Chromium available, run the following against a disposable database with port 18080 free.

```sh
npx playwright install chromium
bash tests/acceptance.sh
```

To use an installed Chrome browser instead, set `AGENTBENCH_CHROME=1`. The acceptance script migrates the database, uses the interactive operator command to create a throwaway account, starts a loopback server, runs the live checks, and shuts that server down on exit. It leaves the test data in the database. CI runs this script after building the application and bridge.

To run individual live checks with an existing **test** server, set `AGENTBENCH_URL` to `http://127.0.0.1:18080` and use the operator token shell setup from the README. Browser tests require `AGENTBENCH_TEST_EMAIL` and `AGENTBENCH_TEST_PASSWORD` for a synthetic operator. To include the showcase browser test, run `node examples/showcase.mjs` for that operator first and set `AGENTBENCH_SHOWCASE=1`. Avoid putting secrets in commands or recording browser traces.

| Check | Observed outcome |
| --- | --- |
| `cargo test -p agentbench-simulation --locked` | Deterministic seed vectors, ledger invariants, mixed command replay, both faults, review ordering, typed products and delayed jobs passed. |
| `cargo test --workspace --locked` | HTTP authentication and isolation, forced rollback, snapshots, version and capacity checks, replay tamper detection, marketplace sharing, console routes and strict MCP discovery passed. |
| `examples/banking/demo.sh` | Both banking walkthroughs passed. A separate run paused after the 504 and resumed after a real server restart. REST and MCP returned matching recorded exchanges. |
| `node tests/openapi.mjs` | Exercised the 35 documented operations and validated examples, live response schemas, starter previews and world-specific contracts. |
| `node tests/live.mjs` | Independent TCP connections yielded one transfer for 20 identical requests. Competing debits, world isolation and the reset race passed. Two agents and a scheduled shopper produced one reservation for the last item. |
| `cargo test -p agentbench-mcp --test bridge --locked -- --ignored` | An actual client connected over stdio, observed a timeout, found the record, reconnected, retried, read a REST-created transfer and detected revocation. |
| `npm run test:browser` | Five flows passed in headless Chrome, covering login, keyboard access, responsive layouts, a one-time token, contract downloads, timeline details, restore, stale tabs, custom actions, sharing, scenario installation and session expiry. The sixth flow also passed against the release preview, checking all three showcase worlds, snapshots and credential revocation. |

All measurements and local checks are reproducible without a hosted service. The CI configuration is in [ci.yml](.github/workflows/ci.yml).
