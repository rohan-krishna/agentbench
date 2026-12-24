# Build a product world

Start with one decision your agent must make. Identify the records it can read, the operations it can request, the conditions that can reject each operation, and anything another user or a background job might do in between. Use fictional values, including in request keys and descriptions.

## Choose a starting point

Open [Marketplace](http://127.0.0.1:18080/marketplace) after [local setup](../../README.md). Choose **Use world** or paste an entire JSON file into **New world → JSON**. The same files are accepted by `POST /api/v1/worlds/previews` and `POST /api/v1/worlds` with an operator token.

| Example | Try this | Evidence to inspect |
| --- | --- | --- |
| [Refund across services](refund.twin.json) | [Run the HTTP client](../../DIGITAL-TWINS.md) using store, warehouse and mail URLs. | Verify the refund, one stock increase and delayed mail delivery. |
| [Returns desk](orders.json) | Refund `ord_01` at time zero. Look up the receipt and retry with the same key. | A 504 hides a successful refund. The order changes from paid to refunded and inventory goes from 7 to 9 once. The warehouse cannot ship it at +60 s. |
| [Support inbox](support.json) | Resolve `case_01` before claiming it, then claim it and try again. | The first attempt returns `claim_first`. The scheduled escalation also checks the current record. |
| [Last item in stock](inventory.json) | Reserve one `sku_01` before +30 s. Restore and advance first. | Exactly one shopper gets the last unit. Inspect the guard failure or the refused actor event. |
| [Shared calendar](calendar.json) | Book `slot_01`, wait through the first 503, then advance 30 s before retrying. | The first attempt saved no receipt. The other guest takes the slot and the retry encounters `slot_taken`. |
| [Workspace provisioning](provisioning.json) | Request four seats for `team_01`. Save a snapshot and advance 45 s. Restore, cancel, and repeat the advance. | One background activation succeeds. In the other generation the worker observes the cancellation and refuses the change. |

### Create a workflow in the form

1. Choose **New world → Custom product → Edit product**. Add a collection named `shipments` with record ID `box_1`. Give the `status` field the string value `ready`.
2. Add an action named `deliver` on `shipments` and enter a description. Choose **Scripted actors only**. Set the condition to `status` equals `ready` and change `status` to `delivered`. Save the action.
3. Add a public `dispatch` action on `shipments`. Choose **Create new record** and set the follow-up action to `deliver`, the delay to `30000` ms, and the actor to `worker`. Save. Remove the sample `requests` collection and its action. Validate and create the world.
4. Under **Connect agent → Try request**, issue an agent token. Submit `dispatch` with ID `box_2` and status `ready`. A lookup with the same key returns the recorded creation result. Close the panel and advance 30 seconds. The new record is now `delivered`. The receipt still describes the original result.
5. Save the starting configuration to the library. To share just the test conditions, use **Scenario → Save scenario**. Inspect the saved definition and publish when ready.

## Map your application logic

A `product.v1` configuration requires `name`, `template` and `product`. The initial data lives under `product.collections`. Each collection maps record IDs to fields. All rows in a collection must have identical field names and types. Use strings, booleans or integers from −9,007,199,254,740,991 through 9,007,199,254,740,991. Use scaled integers for money and other exact quantities. All agent tokens can read all collections in their world. Put private policy in the rules.

Every entry under `product.actions` has a name, collection and public description. Each declared input is required and undeclared inputs fail validation. Set `actor_only` to true for operations reserved for scheduled actors. Use `create` to require an unused record ID and a complete input record. Existing-record actions must declare at least one change.

### Conditions and atomic changes

Every guard has `left`, `op`, `right` and `code`. The first failing guard returns HTTP 409 with that code and leaves the records unchanged. Use `eq` and `ne` for same-type values. For integers, the additional comparisons are `lt`, `lte`, `gt` and `gte`.

| Expression | Value |
| --- | --- |
| `"paid"`, `2`, `true` | Literal value |
| `{"input":"quantity"}` | Input sent with this request |
| `{"field":"units"}` | Field on the primary record |
| `{"collection":"inventory","via":"item","field":"available"}` | Field on the inventory record identified by the primary record's `item` field |

The [returns example](orders.json) uses the following changes in the same action.

```json
[
  {"field":"status","op":"set","value":"refunded"},
  {"field":"refund_cents","op":"set","value":{"field":"total_cents"}},
  {"collection":"inventory","via":"item","field":"available","op":"add","value":{"field":"units"}}
]
```

`set` preserves the field type. `add` and `subtract` operate on integers. Expressions and links resolve against the pre-action data. Changes to the same field accumulate in declaration order. Missing linked records or out-of-range results prevent the entire write. Specify business limits such as nonnegative stock explicitly with guards.

### Actors and faults

`script` takes precedence over `scenario` when present. For product worlds, use `version: 1` and `review_policy: "allow"`. A `run_action` event passes a named actor, a positive `after_ms` offset and an `invocation`. A `set_fault` event arms a one-shot fault or clears it with `null`. A fault can also be set at the script's top level.

```json
{
  "version": 1,
  "review_policy": "allow",
  "fault": "unavailable_before_commit",
  "events": [
    {
      "after_ms": 30000,
      "kind": "run_action",
      "actor": "other_shopper",
      "invocation": {"action":"reserve","record_id":"sku_01","inputs":{"quantity":1}}
    },
    {"after_ms": 45000,"kind":"set_fault","fault":"timeout_after_commit"}
  ]
}
```

Apply this script to [inventory](inventory.json). Agent writes can fail once before committing or deliver a timeout after committing. Lookups, duplicate requests and other actors do not spend agent faults. An actor whose business conditions fail emits a refusal in that advance. It does not retry.

For work triggered by a successful action, use `follow_up` on the action, as in [provisioning](provisioning.json). The delay starts at the successful commit, even when the agent receives a 504. The follow-up targets an existing record in the same collection, uses the same record ID, and accepts fixed typed inputs. Its conditions are rechecked at execution. Retrying a successful request with its key schedules no extra work. Replacing a scenario preserves these jobs.

Identifiers use 1–64 letters, digits, hyphens or underscores. The names `__proto__`, `constructor` and `prototype` are reserved. Scheduled actors cannot be `agent` or `operator`. Product text is limited to 512 UTF-8 bytes with no control characters, slashes or angle brackets. A world accepts 1–16 nonempty collections with up to 1,000 total records, 1–32 fields per record, and 0–48 actions. Each action allows up to 32 inputs, 32 guards, 32 changes and 8 follow-ups.

## Wire an existing agent

Use the world-specific download in **Connect agent** to configure REST tools. AgentBench exposes the following paths relative to `/api/v1/product`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | Base URL with no suffix | Discover collection schemas and public action inputs |
| GET | `/records/{collection}` | Read a page, with optional `after_id` and `limit` |
| GET | `/records/{collection}/{id}` | Read a record at the current virtual time |
| POST | `/actions/{action}` | Submit `record_id` and optional `inputs` with an `Idempotency-Key` header |
| GET | `/receipts?request_key=…` | Read the original successful action result, even if subsequent activity changed the record |

For example, after issuing an agent token in [Returns desk](orders.json), use this in Bash. Keep the same key for a retry. The first request returns a simulated 504. The lookup returns the committed refund.

```bash
read -r -s -p 'Product agent token > ' AGENTBENCH_AGENT_TOKEN
echo
product=http://127.0.0.1:18080/api/v1/product
product_request() {
  curl -q --silent --show-error --noproxy '*' --config - --write-out '\nHTTP %{http_code}\n' "$@" <<CURL
header = "Authorization: Bearer $AGENTBENCH_AGENT_TOKEN"
CURL
}
product_request "$product"
product_request "$product/actions/refund" --header 'Idempotency-Key: refund-01' \
  --header 'Content-Type: application/json' --data '{"record_id":"ord_01"}'
product_request "$product/receipts?request_key=refund-01"
product_request "$product/records/inventory/sku_01"
unset AGENTBENCH_AGENT_TOKEN
```

Use the operator timeline to inspect what the agent could see alongside every internal change. Matching replay verifies the recorded order. It cannot guarantee another live agent will pick those same actions. Model the subset of your service the agent needs, and use an adapter in your own test harness if your existing API uses different paths or payload shapes.
