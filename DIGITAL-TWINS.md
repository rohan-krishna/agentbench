# Run an existing client against a simulated product

Keep your application, model, prompts, tool signatures and orchestration. For a supported HTTP service, change the base URL and supply a disposable AgentBench credential. Your client must preserve the path prefix when joining URLs. If it hardcodes production hosts, uses a signing flow, or discards URL prefixes, configure its transport separately. Keep live credentials out of test processes. Isolate your agent's network and external memory separately.

## First run

1. Choose [Refund across services](http://127.0.0.1:18080/worlds/create?from=refund-services) or import [Order desk](examples/products/orders.openapi.yaml) under **New world → Import OpenAPI**.
2. Review generated rows and actions. Use **Product → Simulated services** to inspect the mapped routes, add another specification, select a bundled scenario or define expected final values. The first import uses service `main`. Additional imports get their own names and collections. Use JSON to link actions across collections.
3. Create the world, open **Connect agent → Original API**, and copy each base URL. Issue an agent credential. Use it as a bearer token or as the value of `X-API-Key`. A single credential accesses the entire active generation, including its native product API. Never give an agent an operator credential.
4. For the refund example, call `POST /v2/orders/ord_01/refund` on the store with a stable `Idempotency-Key`. Retry with that same key. Read `GET /stock/sku_01` on the warehouse. Advance time by 30 seconds and read `GET /deliveries/ord_01` on mail. Check the three outcome assertions and verify replay. A reset or restore requires a fresh credential.

| Service | Example base URL |
| --- | --- |
| store | `http://127.0.0.1:18080/api/v1/twin/store` |
| warehouse | `http://127.0.0.1:18080/api/v1/twin/warehouse` |
| mail | `http://127.0.0.1:18080/api/v1/twin/mail` |

The [world definition](examples/products/refund.twin.json) links an order to inventory and schedules an actor-only mail update. All three services share one clock and event history. No email is sent. Use **Timeout and race** to test a lost refund response and competing shipment. The agent-facing OpenAPI download and MCP bridge expose the native product tools. Keep the source OpenAPI document for the original HTTP client.

## Compare a staging trace

Prepare a [sanitized JSON array](examples/products/refund.trace.json). Use synthetic IDs matching your seed records. Remove headers, credentials and customer data. Under **Product → Compare a sanitized trace**, paste or upload the array. The operator API accepts `POST /api/v1/trace-checks` with `{config, steps}`. Input is limited to 64 steps and 64 KiB including the config. The server simulates requests on an in-memory copy from time zero. It does not contact a staging host, change an existing world or store the submitted trace in a package.

Each request step needs service, uppercase method, path and expected HTTP status. Supply optional query string values in a separate `query` object, a JSON request body in `request.body`, and an idempotency key in `request.key`. A top-level step body checks the exact JSON response. An advance step moves virtual time. Add `assertions` to either step to compare collection, record ID, field and expected value.

The report stops at the first discrepancy. When a trace expects 409 and an update succeeds on a record with a status or state, review the suggested guard. For example, the Order desk importer allows cancelling a shipped order. Try this input.

```json
[{"request":{"service":"main","method":"POST","path":"/orders/orders_02/cancel"},"status":409}]
```

**Apply guard and recheck** changes the draft and repeats the comparison. Test allowed cases too. A single conflict can have other causes. Review custom error bodies in the binding. Trace comparison covers the simulation rules and response transformations. Exercise authentication and transport with a live client.

## Run from CI

Set `AGENTBENCH_URL` to the local server and supply `AGENTBENCH_OPERATOR_TOKEN` through your CI secret store. Run from the repository root with Node and Python 3 installed.

```sh
node examples/evaluate.mjs examples/products/refund.twin.json \
  --trace examples/products/refund.trace.json --advance 30000 \
  -- python3 examples/products/refund_client.py
```

The [runner](examples/evaluate.mjs) checks an optional trace first, creates a private world, launches your chosen command, advances time, compares final records, verifies replay and revokes the credential. It retains the world for inspection. Use `--scenario "Normal"` to select a named scenario. Omit the command for trace-only evaluation. A failed command, failed comparison, missing outcome checks or replay divergence fails the job.

The child gets PATH, AGENTBENCH_AGENT_TOKEN and service variables such as STORE_BASE_URL. The runner supports loopback ports 8000 and 18080, assumes distinct uppercase service variable names, and has a two-minute child timeout. Use your own trusted launcher to supply any model settings. The runner restricts environment variables. It provides no process sandbox. The operator API also works directly from other harnesses.

The [Python](examples/products/refund_client.py) and [Node](tests/twin-client.mjs) clients exercise HTTP. A Rust client exercises MCP. The [real-model framework suite](tests/frameworks/README.md) runs paid and declined refunds and inventory reservations against both a standalone reference fixture and a fresh world for each of LangChain, LangGraph, Vercel AI SDK, Laravel AI SDK and Pydantic AI. Only the store URL and credential change. Applications can also register the native [MCP tools](examples/products/mcp.json) if their tools are configurable.

## Use a dedicated origin or simulate another authentication flow

Open **Connect agent → Original API → Local gateway configuration**. Select an authentication mode and copy the profile into a local file. Review the allowlist before running it. Supply the agent token in `AGENTBENCH_AGENT_TOKEN` and a different disposable client secret of at least 16 characters in `SANDBOX_SECRET`. Start `node examples/gateway.mjs gateway.json` and use the printed origin as the service URL. Set the optional numeric `port` to keep it stable. This [local adapter](examples/gateway.mjs) targets the simulator on 127.0.0.1 port 8000 or 18080. Use a separate adapter per service.

- **Bearer** accepts the configured synthetic secret. The adapter keeps the generation credential private.
- **OAuth** accepts a form POST to `/oauth/token` with `grant_type=client_credentials` and HTTP Basic or form client credentials. Access tokens last five minutes. No interactive login, refresh tokens, federation or scope negotiation is simulated.
- **Signed** uses `X-Client-Id`, Unix seconds in `X-Timestamp` and lowercase hex HMAC-SHA256 in `X-Signature`. Sign the timestamp, HTTP method and path including query, each followed by a newline, then the exact body bytes. The adapter rejects duplicate signatures and timestamps outside five minutes. This is one supported signing profile.
- **Tenant fixtures** use separate client entries, distinct secrets, and agent credentials for different worlds. Each entry gets an explicit list such as `["GET /v2/orders/:id", "POST /v2/orders/:id/refund"]`. Anyone holding a native agent token can access its whole world directly. Keep it in the gateway.
- **Events** require `GET /events` in the client allowlist. The server-sent event stream reports successful writes made through that client. For a local callback add `webhook` with a trusted HTTP receiver on 127.0.0.1 above port 1023 and `webhookKeyEnv` with the name of a separate signing secret. The receiver gets `X-Event-Id` and `X-Signature` containing a hex HMAC-SHA256 of the JSON bytes. Failed delivery gets up to three total attempts. There is no external forwarding, durable outbox or stream replay. Delivery and deduplication are process-local. A hidden commit returning 504 produces an event only on a successful retry.

Use only trusted local configuration. Marketplace packages never supply callback destinations. Restart the adapter with fresh environment variables after a reset. See the [two-tenant integration test](tests/gateway.mjs) for a runnable example.

## Share a package

Set a three-part version, add synthetic outcome checks, and save the world to your library. Review the complete definition before publishing. Each saved design is an independent snapshot. The marketplace displays its version, SHA-256 fingerprint of the stored definition, route count, scenario count and assertion count. Copies preserve the definition. Save a new version as a separate design. The fingerprint identifies content and does not attest to production fidelity. Publishing is scoped to signed-in operators on this server. The app validates route, rule and scenario references when creating worlds. Verify behavior again after modifying any package.

## Supported contract and limits

- OpenAPI 3.0 and 3.1 JSON or YAML, local references, common list envelopes and nested objects with up to six path segments. The importer uses synthetic values. Server URLs and examples are ignored. Review names, enums, defaults and any custom error templates for sensitive values.
- Up to 96 bindings in `product.twin.routes`. Each binding maps a service, method and path to a collection and optional public action. Use dotted wire names in `input` and `output`, required fields, defaults, integer bounds, choices, success status, optional response envelope and `errors` keyed by failure code or HTTP status. An empty output mapping returns the row and ID. Nested parent parameters map to stored reference fields through `parents`. For example, `/teams/{team}/invoices/{id}` binds team to team_id and id to the invoice key. Parent matching constrains reads and updates. The native record ID must still be unique across the collection. Inspect unsupported paths and skipped fields.
- GET collection reads support equality filters on stored fields, limit or per_page up to 100, offset and page. Responses can use string IDs or integer IDs when integer_id is set. An envelope declaring total and next_cursor enables cursor reads. Override the metadata names with pagination.total and pagination.next_cursor. POST can create a record or invoke a transition. PATCH and PUT can update fields. DELETE requires a modeled mutation such as a deleted flag. Unmapped routes fail locally. There is no production fallback.
- Use globally distinct request keys within a world. An omitted key produces a fresh operation on every attempt. State, receipts and virtual time are shared with REST and MCP. Replay checks recorded environment actions. It does not replay external model reasoning.
- Arrays, nullable values and decimal numbers use typed JSON on mapped HTTP routes. The native record, MCP and rule engine represent each as a serialized JSON string through `wire_types`. The existing 512-byte text limit and character restrictions still apply. Arrays start empty. The engine cannot do decimal arithmetic or validate each array element. JSON numbers do not preserve arbitrary precision or trailing zeros.
- Full OpenAPI validation, arbitrary signing protocols, provider-specific error and pagination conventions, exact multi-tenant policy replication, external callbacks and arbitrary streaming protocols are outside these profiles. Validate your own fixtures and error paths before relying on a twin.

## Private JSON replay

Use `product.twin.fixtures` for a dependency with known JSON exchanges, including non-streaming model endpoints. The [upstream suite](tests/frameworks/README.md#unmodified-upstream-agents) demonstrates capturing synthetic requests, running the same agent against the twin and checking the outcome. A minimal world for `POST /api/v1/worlds` looks like this.

```json
{
    "name": "Kernel test",
    "template": "product.v1",
    "product": {
        "collections": { "runs": { "demo": { "active": true } } },
        "actions": {},
        "twin": {
            "version": "1.0.0",
            "routes": [],
            "fixtures": [
                {
                    "service": "kernel",
                    "method": "POST",
                    "path": "/execute",
                    "body": { "code": "print(42)", "request_id": "example" },
                    "ignore": ["/request_id"],
                    "reply": { "status": 200, "body": { "ok": true, "output": "42" } }
                }
            ]
        }
    }
}
```

Set the service base URL to `/api/v1/twin/kernel` on your AgentBench server and use a generation credential. Each service consumes its fixtures in order, including recorded failures. HTTP method, path, query and JSON body must match. Ignored JSON pointers must exist on both sides. They skip value comparisons only. A mismatch or exhausted service returns 409 without moving its cursor. Restoring a snapshot restores the cursors. Use a different service name for stateful routes. The limit is 64 exchanges per world within the 65,536-byte request limit.

Only use synthetic content. Recorded bodies persist in world data. Matching fixture calls store the configured body in history so ignored runtime values are excluded. Rejected fixture calls discard body and query details. Other routes log submitted bodies. Keep credentials in headers. World designs containing recordings are blocked from the shared library and marketplace. AgentBench never forwards an unmatched request to production.

## Record a synthetic dependency

The [recorder](examples/record.mjs) proxies a loopback dependency. It accepts a temporary bearer credential and forwards a separate upstream credential. Point it only at synthetic services you control. It sends real requests to the configured service, including writes. Choose exact paths that contain no secrets.

Save this configuration as `capture.json` with the address of a local test service.

```json
{
    "origin": "http://127.0.0.1:9001",
    "service": "stock",
    "allow": ["GET /items/a1", "PATCH /items/a1"],
    "redact": ["contact", "email"]
}
```

Set `CAPTURE_KEY` to a fresh local secret of at least 16 characters and optionally set `UPSTREAM_KEY` to the upstream bearer token. Run `node examples/record.mjs capture.json /tmp/stock.json`. Change the client URL to the printed address and its bearer to `CAPTURE_KEY`. Stop with Ctrl+C after the last response. The two output files are created with owner-only permissions. Existing files are never overwritten.

1. Inspect the resulting private fixture world and `/tmp/stock.json.trace.json`. Common secret fields and configured field names are masked recursively. Ignored fields still must exist on replay. Query strings with detected secrets are rejected. Headers are excluded. Review free text, path segments, encoded values and streamed fragments yourself. Automatic masking cannot guarantee anonymity.
2. Run `node examples/evaluate.mjs /tmp/stock.json --trace /tmp/stock.json.trace.json` with the local operator settings. A trace and its world must fit together in one 65,536-byte trace-check request. You can create a world separately for larger recordings within the individual request limit.
3. For a stateful update set `"learnUpdate": true` before recording. Read one flat object with a string ID, PATCH one or more changed scalar fields and read it again. Each response must return the complete object with status 200. The compiler requires the last read to confirm exactly the submitted changes. It generates a typed action, a GET route and a PATCH route. Different valid field values now persist on subsequent reads. This mode rejects masked fields. Treat derived records as private even though the generated design is editable. For cross-record effects, guards and jobs, encode the rules explicitly and check the captured trace against them.

### Model streaming and delayed callbacks

The recorder forwards OpenAI-style JSON server-sent events and stores frame data in a private fixture. On the [gateway](examples/gateway.mjs), set `modelStreams: true` on the client with an allowed model route. It emits the stored event names, JSON data and completion marker in order. This covers bounded JSON event streams. Timing, arbitrary response headers and token generation are outside replay. The [live Responses adapter](examples/responses.mjs) keeps short per-session histories in memory for model servers that need the previous input and tool calls supplied explicitly.

To observe scheduled changes, give a trusted gateway client a `clock` configuration like the one below with its own matching world ID and generation. Supply `AGENTBENCH_OPERATOR_TOKEN` to the gateway process only. Use one clock per world.

```json
{
    "clock": {
        "world": "00000000-0000-0000-0000-000000000000",
        "generation": 1,
        "actor": "mailer",
        "action": "notify",
        "fields": ["notified"],
        "interval": 1000
    }
}
```

The interval advances virtual time by that many milliseconds per tick. Each advance is a recorded step. The clock stops on failure. Omit the interval for deterministic tests and call `await server.advance(clientId, milliseconds)` in trusted Node code. Only matching record changes during those advances are sent to the client's SSE subscribers and signed webhook. The payload includes the record ID and allowlisted fields. In-flight callback delivery and retries live in the gateway process. The simulation stores the underlying scheduled job and its effects.
