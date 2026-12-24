# Contributing to AgentBench

Start with the [quickstart](docs/getting-started.md) or [roadmap](ROADMAP.md). For a bug, share a minimal synthetic request, expected state, observed result and the relevant versions. Keep tokens, recordings and real customer data out of issues.

## Publish a world

1. Fork the project. Copy [the rail example](examples/products/travel.json) to a new JSON file in examples/products. Give it a unique name, synthetic records, a guarded action and a competing event.
2. Run the following command from the repository root, replacing the filename. The validator checks decoding, library size, private fixtures, seeding and deterministic advancement through the first minute.

```sh
cargo run --locked -p agentbench-simulation --example verify-world -- examples/products/travel.json
```

3. Register the JSON in `starters()` in src/actions/marketplace.rs. Add a row to [the catalog](docs/worlds.md) and a test to crates/simulation/tests/product.rs covering success, a rejection and the race. For a scenario, add a compatible preset and a replay test instead.
4. Submit a pull request describing the business assumptions, sources and limitations. Contributors must have permission to distribute the data under the project license. Reviewers check for secrets, realistic policy behavior, failure cases and reproducibility. CI runs kernel checks, starter validation and the website tests. Accepted starters ship with the next build.

## Share on one server

Save a world or scenario to the private library, review the starting definition and choose **Publish**. Other signed-in operators on that server can inspect and copy it. Private replay fixtures cannot be included in a published world. Verification checks deterministic behavior, never the truth of your business assumptions.

## Development checks

Run `cargo fmt --all -- --check`, `cargo test --locked -p agentbench-simulation`, `npm run types:check` and `npm run check`. Use a separate disposable PostgreSQL database for the [full test suite](README.md). See [site setup](docs/pages.md) for preview commands.
