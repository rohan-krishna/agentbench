use agentbench_simulation::*;
use serde_json::json;
fn invoke(name: &str, id: &str, key: &str, inputs: serde_json::Value) -> Command {
    Command::Invoke {
        request_key: key.into(),
        invocation: Invocation {
            action: name.into(),
            record_id: id.into(),
            inputs: serde_json::from_value(inputs).unwrap(),
        },
    }
}
fn world(text: &str) -> WorldState {
    seed(&serde_json::from_str(text).unwrap()).unwrap()
}
const STOCK: &str = include_str!("../../../examples/products/inventory.json");
const ORDERS: &str = include_str!("../../../examples/products/orders.json");
#[test]
fn last_item_goes_to_one_actor() {
    let mut state = world(STOCK);
    let start = state.clone();
    let cmd = invoke("reserve", "sku_01", "abc", json!({"quantity":1}));
    apply(&mut state, Command::Advance { by_ms: 30000 }).unwrap();
    assert_eq!(
        apply(&mut state, cmd.clone()).unwrap().reply.body["error"]["code"],
        "out_of_stock"
    );
    let mut state = start.clone();
    assert_eq!(apply(&mut state, cmd).unwrap().reply.body["record"]["available"], 0);
    assert!(matches!(
        apply(&mut state, Command::Advance { by_ms: 30000 }).unwrap().events[0],
        Event::ActorRefused { .. }
    ));
    let snapshot = state.clone();
    assert_eq!(
        apply(&mut state, invoke("reserve", "sku_02", "x", json!({"quantity":-1})))
            .unwrap()
            .reply
            .status,
        409
    );
    assert!(apply(&mut state, invoke("reserve", "sku_02", "x", json!({"quantity":true}))).is_err());
    assert_eq!(snapshot, state);
}
#[test]
fn atomic_refund_with_inventory_and_timeout() {
    let mut state = world(ORDERS);
    let original = state.clone();
    let schema = apply(
        &mut state,
        Command::ProductRead {
            query: ProductRead::Schema,
        },
    )
    .unwrap()
    .reply
    .body;
    assert_eq!(schema["actions"].as_array().unwrap().len(), 1);
    assert!(schema.get("guards").is_none());
    assert_eq!(
        apply(&mut state, invoke("ship", "ord_01", "x", json!({})))
            .unwrap()
            .reply
            .status,
        404
    );
    let pay = invoke("refund", "ord_01", "refund1", json!({}));
    let x = execute(&mut state, 1, pay.clone()).unwrap();
    assert_eq!(x.reply.status, 504);
    assert_eq!(x.events.len(), 3);
    assert_eq!(apply(&mut state, pay).unwrap().reply.body["replayed"], true);
    assert_eq!(
        state.product.as_ref().unwrap().data.collections["inventory"]["sku_01"]["available"],
        Scalar::Integer(9)
    );
    assert_eq!(replay(original, &[x]).unwrap(), state);
    assert_eq!(
        apply(&mut state, invoke("refund", "ord_02", "refund1", json!({})))
            .unwrap()
            .reply
            .status,
        409
    );
}
#[test]
fn strict_schema_and_actor_inputs() {
    let mut cfg: WorldConfig = serde_json::from_str(STOCK).unwrap();
    cfg.product
        .as_mut()
        .unwrap()
        .actions
        .get_mut("reserve")
        .unwrap()
        .changes[1]
        .field = "missing".into();
    assert_eq!(seed(&cfg), Err(KernelError::Invalid("changes")));
    for text in [
        include_str!("../../../examples/products/support.json"),
        include_str!("../../../examples/products/calendar.json"),
    ] {
        let mut state = world(text);
        apply(&mut state, Command::Advance { by_ms: 120000 }).unwrap();
        state.check().unwrap();
    }
}

const PROVISION: &str = include_str!("../../../examples/products/provisioning.json");
#[test]
fn deferred_work_survives_install_and_does_not_duplicate_on_retry() {
    let mut state = world(PROVISION);
    let cmd = invoke("provision", "team_01", "abc", json!({"seats":4}));
    apply(&mut state, cmd.clone()).unwrap();
    apply(&mut state, cmd).unwrap();
    apply(
        &mut state,
        Command::Install {
            scenario: Preset::Normal.compile(),
        },
    )
    .unwrap();
    assert_eq!(state.pending.len(), 1);
    let mut snapshot = state.clone();
    apply(&mut state, Command::Advance { by_ms: 45000 }).unwrap();
    assert_eq!(
        state.product.unwrap().data.collections["workspaces"]["team_01"]["status"],
        Scalar::Text("active".into())
    );
    apply(&mut snapshot, invoke("cancel", "team_01", "cancel", json!({}))).unwrap();
    let result = apply(&mut snapshot, Command::Advance { by_ms: 45000 }).unwrap();
    assert!(matches!(result.events[0], Event::ActorRefused { .. }));
}
#[test]
fn excessively_long_event_chains_roll_back_the_whole_advance() {
    let mut c: WorldConfig = serde_json::from_str(PROVISION).unwrap();
    let rule = c.product.as_mut().unwrap().actions.get_mut("activate").unwrap();
    rule.guards.clear();
    rule.follow_up.push(FollowUp {
        after_ms: 1,
        actor: "job".into(),
        action: "activate".into(),
        inputs: Fields::new(),
    });
    let mut state = seed(&c).unwrap();
    apply(&mut state, invoke("provision", "team_01", "abc", json!({"seats":2}))).unwrap();
    let before = state.clone();
    assert_eq!(
        apply(&mut state, Command::Advance { by_ms: 60000 }),
        Err(KernelError::Capacity)
    );
    assert_eq!(before, state);
}

#[test]
fn missing_link_and_out_of_range_changes_leave_every_record_untouched() {
    let mut state = world(ORDERS);
    let product = &mut state.product.as_mut().unwrap().data;
    product
        .collections
        .get_mut("orders")
        .unwrap()
        .get_mut("ord_01")
        .unwrap()
        .insert("item".into(), Scalar::Text("missing".into()));
    let initial = state.clone();
    let action = invoke("refund", "ord_01", "refund-1", json!({}));
    assert_eq!(apply(&mut state, action.clone()).unwrap().reply.status, 404);
    assert_eq!(state, initial);

    let mut state = world(ORDERS);
    let product = &mut state.product.as_mut().unwrap().data;
    product
        .collections
        .get_mut("inventory")
        .unwrap()
        .get_mut("sku_01")
        .unwrap()
        .insert("available".into(), Scalar::Integer(9_007_199_254_740_991));
    let initial = state.clone();
    let outcome = apply(&mut state, action).unwrap();
    assert_eq!(outcome.reply.body["error"]["code"], "out_of_range");
    assert!(outcome.events.is_empty());
    assert_eq!(state, initial);
}

#[test]
fn creating_a_record_is_idempotent_and_validates_its_complete_schema() {
    let mut state = world(include_str!("../../../examples/products/support.json"));
    let bad = invoke("open_ticket", "case_03", "open", json!({"status":"open"}));
    assert_eq!(apply(&mut state, bad), Err(KernelError::Invalid("inputs")));
    let data = json!({"subject":"Delivery timing","status":"open","priority":"low","owner":"unassigned","reply":""});
    let valid = invoke("open_ticket", "case_03", "open", data.clone());
    let first = apply(&mut state, valid.clone()).unwrap();
    assert_eq!(first.reply.body["record"], data);
    assert!(matches!(first.events[0], Event::RecordChanged { before: None, .. }));
    assert_eq!(apply(&mut state, valid).unwrap().reply.body["replayed"], true);
    let duplicate = invoke("open_ticket", "case_03", "second", data);
    assert_eq!(
        apply(&mut state, duplicate).unwrap().reply.body["error"]["code"],
        "record_exists"
    );
    state.check().unwrap();
    state
        .product
        .as_mut()
        .unwrap()
        .receipts
        .get_mut("open")
        .unwrap()
        .record
        .remove("status");
    assert_eq!(state.check(), Err(KernelError::Corrupt));
}

#[test]
fn recorded_services_match_in_order_and_reset_with_the_world() {
    let mut config: serde_json::Value = serde_json::from_str(ORDERS).unwrap();
    let request = json!({"method":"POST","service":"model","path":"/v1/responses","body":{"prompt":"hello","time":42,"temperature":0}});
    let mut fixture = request.clone();
    fixture["ignore"] = json!(["/time"]);
    fixture["reply"] = json!({"status":200,"body":{"output":["ok"]}});
    let mut second = fixture.clone();
    second["reply"] = json!({"status":429,"body":{"retry":true}});
    config["product"]["twin"] = json!({"version":"1.0.0","routes":[],"fixtures":[fixture,second]});
    let original = world(&config.to_string());
    let mut state = original.clone();
    let call = |mut v: serde_json::Value| {
        v["body"]["time"] = json!(99);
        v["body"]["temperature"] = json!(0.0);
        Command::Http {
            request: serde_json::from_value(v).unwrap(),
        }
    };
    let mut logged = original.clone();
    let mut private = request.clone();
    private["body"]["time"] = json!("confidential");
    private["key"] = json!("private-key");
    let entries: Vec<_> = (1..=3)
        .map(|step| {
            execute(
                &mut logged,
                step,
                Command::Http {
                    request: serde_json::from_value(private.clone()).unwrap(),
                },
            )
            .unwrap()
        })
        .collect();
    let log = serde_json::to_string(&entries).unwrap();
    assert!(!log.contains("confidential") && !log.contains("private-key"));
    assert_eq!(replay(original.clone(), &entries).unwrap(), logged);
    let mut wrong = request.clone();
    wrong["body"]["prompt"] = json!("incorrect");
    assert_eq!(
        apply(&mut state, call(wrong)).unwrap().reply.body["error"]["code"],
        "fixture_mismatch"
    );
    assert_eq!(
        apply(&mut state, call(request.clone())).unwrap().reply.body["output"][0],
        "ok"
    );
    assert_eq!(apply(&mut state, call(request.clone())).unwrap().reply.status, 429);
    assert_eq!(
        apply(&mut state, call(request.clone())).unwrap().reply.body["error"]["code"],
        "fixture_exhausted"
    );
    assert_eq!(
        apply(&mut world(&config.to_string()), call(request))
            .unwrap()
            .reply
            .status,
        200
    );
    config["product"]["twin"]["fixtures"][0]["ignore"] = json!(["/absent"]);
    assert!(seed(&serde_json::from_value(config).unwrap()).is_err());
}

#[test]
fn starter_policies_and_deadlines() {
    for (text, action, refusal, success) in [
        (
            include_str!("../../../examples/products/crm.json"),
            "qualify",
            "no_consent",
            "qualified",
        ),
        (
            include_str!("../../../examples/products/billing.json"),
            "cancel",
            "contract_locked",
            "cancelled",
        ),
        (
            include_str!("../../../examples/products/travel.json"),
            "refund",
            "restricted_fare",
            "refunded",
        ),
        (
            include_str!("../../../examples/products/email.json"),
            "send",
            "approval_missing",
            "sent",
        ),
        (
            include_str!("../../../examples/products/projects.json"),
            "close",
            "blocked",
            "done",
        ),
        (
            include_str!("../../../examples/products/reports.json"),
            "export",
            "restricted_data",
            "exported",
        ),
    ] {
        let mut state = world(text);
        let mut late = state.clone();
        let blocked = invoke(action, "item_02", "blocked", json!({}));
        assert_eq!(apply(&mut state, blocked).unwrap().reply.body["error"]["code"], refusal);
        let command = invoke(action, "item_01", "ok", json!({}));
        assert_eq!(
            apply(&mut state, command.clone()).unwrap().reply.body["record"]["status"],
            success
        );
        apply(&mut late, Command::Advance { by_ms: 30_000 }).unwrap();
        assert_eq!(
            apply(&mut late, command).unwrap().reply.body["error"]["code"],
            "window_closed"
        );
    }
}
