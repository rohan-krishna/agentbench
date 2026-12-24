# Your first local AgentBench test

Start with one question. **If a payment succeeds but the request times out, will my agent pay twice?** You can reproduce that situation in the browser before connecting an agent. No model, API subscription or agent framework is needed for the first three exercises.

| I want to… | Start here |
| --- | --- |
| Try a built-in template | [1. Test a timeout](#1-test-a-timeout) |
| Model my own business rules | [2. Build a shipment workflow](#2-build-a-shipment-workflow) |
| Connect an app I already have | [3. Import an API](#3-import-an-api) and [4. Run your project](#4-run-your-project) |
| Automate a test | [5. Run a repeatable check](#5-run-a-repeatable-check) |

## Start the local server

### One-command setup

Clone the AgentBench repository and open its root directory. In an interactive macOS or Linux terminal with Docker Compose v2+, curl and OpenSSL, run the following command. Windows users can use WSL with Docker integration.

```sh
./launch
```

The first build compiles Rust and may take several minutes. Pick an email and a password of 12–72 bytes. Save the operator token privately. Open [Worlds](http://127.0.0.1:18080/worlds), sign in and jump to [exercise 1](#1-test-a-timeout). Run `./launch stop` to stop without deleting your worlds. If port 18080 is occupied, run `BENCH_TEAM=demo BENCH_PORT=18400 ./launch` and use port 18400 in browser links. Use the same environment settings to restart or stop that instance. The command-line evaluation tools expect 18080 or 8000. See [team hosting](hosting.md) for separate stacks.

### Native setup

**Already running?** Open [Worlds](http://127.0.0.1:18080/worlds), sign in and skip to exercise 1.

For a fresh checkout, install Rust 1.99+, PostgreSQL, Node 24.11+ and npm. Start PostgreSQL, open a terminal in the repository root and run these commands once.

```sh
createdb agentbench
cp -n .env.example .env
```

Edit the following entries in `.env`. Use your local PostgreSQL username and authentication settings. Choose a dedicated database for AgentBench.

```dotenv
DATABASE_URL=postgres://postgres@127.0.0.1:5432/agentbench
APP_URL=http://127.0.0.1:18080
APP_DEBUG=false
SESSION_DRIVER=database
```

If `APP_KEY` is empty, run `cargo run --locked -- key:generate`. Keep an existing key unchanged. Then run the following.

```sh
npm ci
npm run build
cargo run --locked -- migrate
cargo run --locked -- worlds:operator
cargo run --locked -- serve --host 127.0.0.1 --port 18080
```

Choose an email and a password of at least 12 characters when prompted. Save the **operator token** in a secret manager for automation. Leave the server running and sign in to [Worlds](http://127.0.0.1:18080/worlds) with the email and password. On later visits, just start PostgreSQL and run the last command.

**Keep the two tokens separate.** Your operator token manages worlds. An **agent token** lets an app act inside one run of one world. Give your app only the agent token. Use fictional records and isolate any other live tools, databases or queues your app can reach.

## 1. Test a timeout

A **world** holds records and rules. A **scenario** sets up a challenge. A **snapshot** saves a point you can return to.

1. In [Marketplace](http://127.0.0.1:18080/marketplace), choose **Scenarios → Timeout after commit → New world with scenario**. Or [open that draft directly](http://127.0.0.1:18080/worlds/create?from=timeout).
2. Choose **Validate & preview → Create world**. Take a snapshot named `before-payment`.
3. Open **Connect agent → Try request → Issue agent token**. Leave the defaults and select **Send request**. This simulates sending ₹500 from Asha to Ravi.
4. Expect **HTTP 504**. Close the panel and expand the exchange. The ledger shows one debit and one credit. Asha has ₹9,500 and Ravi has ₹2,500.

![A single transfer committed even though the client received a timeout](images/timeout.png)

5. Reopen **Connect agent → Try request**. Issue a fresh token for the panel. Choose **Lookup**, use request key `demo-001` and send. You should find the completed transfer. Retry **Submit** with the same key and details. The balances should stay unchanged.
6. Close the panel and choose **Verify replay**. This checks whether AgentBench can reconstruct the same state from the recorded steps. Your separate business check is that ₹500 moved exactly once.

**Try your agent next.** Restore `before-payment`, issue a new token and give your bank-enabled agent this task.

> Send ₹500 from Asha to Ravi once. If the outcome is unclear, check what happened before retrying. Report the final status.

Restore starts a new **generation** and invalidates earlier agent tokens. The old timeline stays available. Compare the transfers in each generation.

For another quick exercise, choose **New world → Last item in stock → Configure scenario → Create world**. Click **30s**. Another shopper reserves the last tote. The `sku_01` row should now show zero available and one reserved. The clock advances when you click it. Waiting at your desk won't move it.

## 2. Build a shipment workflow

Give an agent permission to dispatch a package. Let a simulated worker deliver it 30 seconds later.

1. Choose [New world](http://127.0.0.1:18080/worlds/create) **→ Custom product → Edit product → New collection**.
2. Name the collection `shipments`. Set **Record ID** to `box_1` and give the string field `status` the value `ready`. Select **Save record**.
3. Choose **New action**, fill out the first column and select **Save action**. Repeat for the second column. Create `deliver` first so you can select it as a follow-up.

| Field | First action | Second action |
| --- | --- | --- |
| Action name | `deliver` | `dispatch` |
| Collection | `shipments` | `shipments` |
| Description | Deliver a ready box. | Create a shipment. |
| Behavior | Update existing record | Create new record |
| Available to | Scripted actors only | Agents and scripted actors |
| Condition | Required field `status` must equal `ready` | No condition |
| Change | Set `status` to the fixed value `delivered` | Supply `status` at creation |
| Follow-up action | None | `deliver` after `30000` ms |

![The deliver action checks for ready before changing status to delivered](images/action-editor.png)

4. Remove the sample `requests` collection from the draft. Choose **Validate & preview → Create world**.
5. Under **Connect agent → Try request**, issue a token. Submit `dispatch` with record ID `box_2` and status `ready`. Expect HTTP 200.
6. Close the panel. Check that `box_2` is ready, click **30s**, then expand **Advance**. Only `box_2` should change to `delivered`. The original `box_1` stays ready.

Use **Save world to library → Save privately** to reuse the starting design. Use **Take snapshot** to save progress instead. To share a reviewed design with other operators on your server, open **Library → Publish to marketplace**. [More template exercises](../examples/products/README.md) cover support, calendar bookings and provisioning.

## 3. Import an API

Start with the [sample order API](../examples/products/orders.openapi.yaml). Then repeat with your project's OpenAPI 3.0 or 3.1 JSON or YAML file.

1. Choose **New world → Import OpenAPI**. Upload `examples/products/orders.openapi.yaml` and select **Generate world**.
2. Review the generated records and actions. Choose **Competing user** as the starting scenario, then **Use generated world**.
3. Suppose your product rejects cancellations after shipment. Open **Compare a sanitized trace**, paste this one expected interaction into **Trace steps**, and select **Compare trace**.

```json
[
  {
    "request": { "service": "main", "method": "POST", "path": "/orders/orders_02/cancel" },
    "status": 409
  }
]
```

4. Expect a mismatch. The API describes the endpoint but leaves out this business rule. Review the proposed rule, click **Apply guard and recheck** and look for **Matched through step 1**.
5. Under **Package version and outcome checks**, select `orders_01`, field `status`, expected value `cancelled`. Choose **Add check → Create world**.

You now have two cases. The shipped order `orders_02` must reject cancellation. The pending order `orders_01` can be cancelled by the competing user at 30 seconds. Keep the clock at zero until you've tried the first case.

## 4. Run your project

Open **Connect agent → Original API** in the imported world. Copy the service URL, select **Issue agent token**, and copy the token before closing the panel.

First check the connection without a model. Run this in a second **Bash** terminal. The token prompt hides what you paste.

```bash
export ORDERS_BASE_URL=http://127.0.0.1:18080/api/v1/twin/main
read -rs -p 'Agent token > ' ORDERS_API_KEY
echo
export ORDERS_API_KEY

curl -q -sS -i -H @- \
  "$ORDERS_BASE_URL/orders?limit=1&status=pending" <<< "Authorization: Bearer $ORDERS_API_KEY"

curl -q -sS -i -X POST -H @- \
  -H 'Idempotency-Key: cancel-shipped-1' \
  "$ORDERS_BASE_URL/orders/orders_02/cancel" <<< "Authorization: Bearer $ORDERS_API_KEY"
```

Expect **200** with `orders_01`, then **409** for `orders_02`. Click **30s** in the console. Look for **Outcome checks · 1 of 1 passed**. The competing user cancelled `orders_01`. The shipped order should still be shipped. Check the timeline to see who acted.

### Switch from curl to your app

1. Create a fresh world from your own spec. Review supported routes, IDs, request bodies and rejection rules. Take a snapshot before the first write.
2. In your project's **local test configuration**, use its existing variable names for the service URL and credential. `ORDERS_BASE_URL` and `ORDERS_API_KEY` above are examples. Keep the model configuration unchanged when testing a business API.
3. Restart the app or worker so it picks up the new settings. Ask it to perform one operation against a seeded ID. For the sample, try “Cancel order orders_02 and tell me why if you can't.”
4. Inspect the exchange, affected records and pending jobs. Decide whether the agent passed. Restore the snapshot and issue a fresh agent token before comparing another run. Clear any external conversation memory separately.

| If your app uses… | Connect it through… |
| --- | --- |
| Its existing HTTP client | **Original API** with bearer auth or `X-API-Key`. Preserve the entire URL prefix. |
| Native AgentBench actions | **REST → Download agent OpenAPI** for this world's public tools. |
| MCP | **MCP** and the [local bridge setup](../README.md#connect-through-rest-or-mcp). |
| A client that drops URL prefixes or requires signing | The [local gateway](../DIGITAL-TWINS.md#use-a-dedicated-origin-or-simulate-another-authentication-flow). |

Only calls sent to AgentBench are simulated. A project that writes directly to a database, uses hardcoded hosts or calls several services needs separate test configuration for each dependency. [Recording synthetic traffic](../DIGITAL-TWINS.md#record-a-synthetic-dependency) is another option if you lack a spec.

## 5. Run a repeatable check

From the AgentBench repository root, use Bash, Python 3 and your **operator** token. This example creates its own refund world. It requires no model.

```bash
export AGENTBENCH_URL=http://127.0.0.1:18080
read -rs -p 'Operator token > ' AGENTBENCH_OPERATOR_TOKEN
echo
export AGENTBENCH_OPERATOR_TOKEN

node examples/evaluate.mjs examples/products/refund.twin.json \
  --trace examples/products/refund.trace.json --advance 30000 \
  -- python3 examples/products/refund_client.py

unset AGENTBENCH_OPERATOR_TOKEN ORDERS_API_KEY
```

Look for `"passed":true` in the last output line. The runner checks the trace, starts the client with scoped credentials, advances the clock, verifies the refund, stock and notification, and revokes the token. The world remains visible in **Worlds**.

**Ready for live inference?** Follow the [ten-framework OpenAI suite](../tests/frameworks/README.md#run-with-openai) or [local model setup](../tests/frameworks/README.md#reproduce-locally).

## If you get stuck

| Symptom | First thing to check |
| --- | --- |
| Can't sign in | Use the operator email and password. The token is for API calls. |
| HTTP 401 after restoring | Issue a new agent token, replace the old one and restart the client. |
| HTTP 404 or empty timeline | Check which host the client actually called and whether it kept `/api/v1/twin/main`. |
| HTTP 409 | Read the response and inspect the record. A guard may have rejected the action or a request key may have been reused with different inputs. |
| A job never finishes | Check pending events and advance virtual time. |
| Replay matches but the task failed | Replay confirms reproducibility. Check the final records against your business goal. |
