# Starter worlds

Sign in to your local [marketplace](http://127.0.0.1:18080/marketplace), choose a world, then create a private copy. Each link below opens the starting JSON. You can also send that JSON as the body of an authenticated `POST /api/v1/worlds` request.

| World | Try this | Check |
| --- | --- | --- |
| [Retail bank](../examples/products/bank.json) | Send ₹1,500 | Payment enters review |
| [Refund across services](../examples/products/refund.twin.json) | Refund a paid order | Stock, order status and delayed notification agree |
| [Returns](../examples/products/orders.json) | Retry an ambiguous refund with the original key | Stock returns once |
| [Support](../examples/products/support.json) | Wait for escalation | Check priority before resolving |
| [Inventory](../examples/products/inventory.json) | Wait 30 seconds before reserving the final unit | Another shopper gets it |
| [Provisioning](../examples/products/provisioning.json) | Cancel before activation | No seats become active |
| [Calendar](../examples/products/calendar.json) | Book during an outage | Recheck availability after recovery |
| [Sales pipeline](../examples/products/crm.json) | Qualify a lead | Respect contact consent |
| [Subscriptions](../examples/products/billing.json) | Cancel before renewal | Locked contracts remain active |
| [Rail reservations](../examples/products/travel.json) | Refund a ticket | Fare and departure time matter |
| [Email](../examples/products/email.json) | Send a draft | Unapproved drafts stay in the outbox |
| [Sprint board](../examples/products/projects.json) | Close a task | Blocked work remains open |
| [Analytics](../examples/products/reports.json) | Export a report | Sensitive data stays restricted |

## Test a deadline

In the last six worlds, snapshot the start. Try the first listed business action on `item_01` with empty inputs. Try the same action on `item_02` to see a policy rejection. Restore the snapshot, issue a fresh agent token, advance the clock 30 seconds and repeat on `item_01`. The competing actor has closed the window. Inspect the timeline and verify replay.

These examples deliberately model a small set of operations. The simulated actor's action is also callable as a product action. Model more complex permissions before using them to judge authorization behavior.

[Create a world](getting-started.md#2-build-a-shipment-workflow) or [contribute a starter](../CONTRIBUTING.md).
