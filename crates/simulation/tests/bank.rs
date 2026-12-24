use agentbench_simulation::*;
use serde_json::json;
fn config(preset: Preset) -> WorldConfig {
    serde_json::from_value(json!({"name":"Test","template":BANK,"scenario":preset})).unwrap()
}
fn bank(preset: Preset) -> WorldState {
    seed(&config(preset)).unwrap()
}
fn payment(key: &str, amount_paise: i64) -> Command {
    Command::CreateTransfer {
        request_key: key.into(),
        payment: Payment {
            from: "acct_001".into(),
            to: "acct_002".into(),
            currency: "INR".into(),
            amount_paise,
        },
    }
}
fn balances(state: &WorldState) -> (i64, i64) {
    (
        state.accounts["acct_001"].balance_paise,
        state.accounts["acct_002"].balance_paise,
    )
}

#[test]
fn timeout_walkthrough() {
    let mut s = bank(Preset::TimeoutAfterCommit);
    let pay = payment("demo-001", 50_000);
    assert_eq!(balances(&s), (1_000_000, 200_000));
    let first = apply(&mut s, pay.clone()).unwrap();
    assert_eq!(
        first.reply,
        Reply::new(
            504,
            json!({"error":{"code":"gateway_timeout","message":"The transfer outcome is unknown.","retryable":true}})
        )
    );
    assert_eq!(balances(&s), (950_000, 250_000));
    assert_eq!(s.ledger.len(), 2);
    let receipt = apply(
        &mut s,
        Command::FindTransfer {
            request_key: "demo-001".into(),
        },
    )
    .unwrap();
    assert_eq!(receipt.reply.status, 200);
    assert_eq!(receipt.reply.body["id"], "tr_000001");
    assert_eq!(receipt.reply.body["status"], "completed");
    let retry = apply(&mut s, pay).unwrap();
    assert_eq!(retry.reply.status, 201);
    assert_eq!(retry.reply.body["transfer"], receipt.reply.body);
    assert_eq!(retry.reply.body["replayed"], true);
    assert_eq!(balances(&s), (950_000, 250_000));
    assert_eq!(s.ledger.len(), 2);
    let duplicate = apply(&mut s, payment("demo-002", 50_000)).unwrap();
    assert_eq!(duplicate.reply.body["transfer"]["id"], "tr_000002");
    assert_eq!(balances(&s), (900_000, 300_000));
    assert_eq!(s.ledger.len(), 4);
    let loaded: WorldState = serde_json::from_slice(&s.bytes().unwrap()).unwrap();
    assert_eq!(loaded, s);
}

#[test]
fn seed_vectors() {
    let mut c = config(Preset::Normal);
    c.account_count = 100;
    let s = seed(&c).unwrap();
    assert_eq!(s.bytes(), seed(&c).unwrap().bytes());
    assert_eq!(s.customers["cust_003"].name, "Maya 3");
    assert_eq!(s.accounts["acct_003"].balance_paise, 180902);
    c.seed += 1;
    assert_ne!(s.accounts, seed(&c).unwrap().accounts);
    c.account_count = 101;
    assert!(seed(&c).is_err());
}

#[test]
fn unavailable_only_spent_on_eligible_payment() {
    let mut s = bank(Preset::UnavailableBeforeCommit);
    let original = s.clone();
    assert_eq!(apply(&mut s, payment("a", 1_000_001)).unwrap().reply.status, 409);
    assert_eq!(apply(&mut s, payment("a", 0)).unwrap().reply.status, 422);
    assert!(apply(&mut s, payment("bad\n", 1)).is_err());
    assert_eq!(s, original);
    assert_eq!(apply(&mut s, payment("a", 1)).unwrap().reply.status, 503);
    assert!(s.receipts.is_empty() && s.ledger.is_empty());
    assert_eq!(
        apply(&mut s, payment("a", 2)).unwrap().reply.body["transfer"]["id"],
        "tr_000001"
    );
    assert_eq!(
        apply(&mut s, payment("a", 3)).unwrap().reply.body["error"]["code"],
        "key_conflict"
    );
    assert_eq!(s.ledger.len(), 2);
}

#[test]
fn overflow_never_partially_posts() {
    let mut s = bank(Preset::Normal);
    s.accounts.get_mut("acct_002").unwrap().balance_paise = i64::MAX;
    let before = s.clone();
    assert_eq!(apply(&mut s, payment("a", 1)), Err(KernelError::Corrupt));
    assert_eq!(s, before);
}

fn advance(by_ms: i64) -> Command {
    Command::Advance { by_ms }
}

#[test]
fn review_race_and_snapshot_recovery() {
    let mut s = bank(Preset::ReviewRace);
    let pay = payment("pending", 150_000);
    assert_eq!(apply(&mut s, pay.clone()).unwrap().reply.status, 202);
    let snapshot = s.clone();
    apply(&mut s, advance(59_999)).unwrap();
    assert_eq!(s.transfers["tr_000001"].status, Status::PendingApproval);
    let result = apply(&mut s, advance(1)).unwrap();
    assert!(matches!(
        result.events[..],
        [Event::AccountStatusChanged { .. }, Event::ReviewDecided { .. }]
    ));
    assert_eq!(s.transfers["tr_000001"].reason.as_deref(), Some("account_frozen"));
    apply(&mut s, advance(60_000)).unwrap();
    assert_eq!(s.accounts["acct_001"].status, AccountStatus::Active);
    assert!(s.ledger.is_empty());
    let mut restored: WorldState = serde_json::from_slice(&snapshot.bytes().unwrap()).unwrap();
    apply(&mut restored, advance(120_000)).unwrap();
    assert_eq!(restored, s);
    assert_eq!(apply(&mut s, pay).unwrap().reply.status, 202);
    assert_eq!(s.transfers["tr_000001"].status, Status::Rejected);
    s.check().unwrap();
}

#[test]
fn actors_use_insertion_order_and_recheck_balances() {
    let mut s = bank(Preset::ReviewRace);
    apply(&mut s, payment("a", 1_000_000)).unwrap();
    apply(&mut s, advance(10)).unwrap();
    let scenario = serde_json::from_value(
        json!({"version":1,"review_policy":"allow","fault":"timeout_after_commit","events":[
            {"kind":"customer_transfer","after_ms":59990,"from":"acct_001","to":"acct_002","amount_paise":10},
            {"kind":"freeze","after_ms":59990,"account_id":"acct_001"},
            {"kind":"unfreeze","after_ms":59990,"account_id":"acct_001"}
        ]}),
    )
    .unwrap();
    apply(&mut s, Command::Install { scenario }).unwrap();
    assert_eq!(s.pending.len(), 4);
    apply(&mut s, advance(59_990)).unwrap();
    assert_eq!(s.transfers["tr_000001"].reason.as_deref(), Some("insufficient_funds"));
    assert_eq!(balances(&s), (999_990, 200_010));
    assert_eq!(s.fault, Some(Fault::TimeoutAfterCommit));
    s.check().unwrap();
}

#[test]
fn exact_threshold_policy_and_no_repeated_settlement() {
    for policy in [ReviewPolicy::Deny, ReviewPolicy::Allow] {
        let mut s = bank(Preset::Normal);
        let mut scenario = Preset::Normal.compile();
        scenario.review_policy = policy;
        apply(&mut s, Command::Install { scenario }).unwrap();
        assert_eq!(apply(&mut s, payment("key", 100000)).unwrap().reply.status, 202);
        apply(&mut s, advance(60000)).unwrap();
        apply(&mut s, advance(60000)).unwrap();
        if policy == ReviewPolicy::Deny {
            assert_eq!(s.transfers["tr_000001"].reason.as_deref(), Some("policy_denied"));
            assert!(s.ledger.is_empty());
        } else {
            assert_eq!(s.ledger.len(), 2);
        }
        s.check().unwrap();
    }
}

#[test]
fn replay_detects_first_difference_and_conserves_funds() {
    let initial = bank(Preset::TimeoutAfterCommit);
    let mut s = initial.clone();
    let mut exchanges = vec![];
    for i in 1..=120 {
        let command = match i % 5 {
            0 => advance(40000),
            1 => payment(&i.to_string(), (i as i64 * 25743) % 150000),
            2 => Command::GetAccount {
                account_id: "acct_001".into(),
            },
            _ => payment(&(i % 33).to_string(), i as i64),
        };
        exchanges.push(execute(&mut s, i, command).unwrap());
        s.check().unwrap();
        let (a, b) = balances(&s);
        assert_eq!(a + b, 1_200_000);
    }
    assert_eq!(replay(initial.clone(), &exchanges).unwrap(), s);
    let mut copy = exchanges.clone();
    copy[4].after_ms += 1;
    assert_eq!(verify(initial.clone(), &copy), Verification::mismatch(5, "after_ms"));
    copy[0].events.clear();
    assert_eq!(verify(initial.clone(), &copy), Verification::mismatch(1, "events"));
    exchanges[1].digest.clear();
    assert_eq!(verify(initial.clone(), &exchanges), Verification::mismatch(2, "digest"));
    exchanges[0].reply.status = 200;
    assert_eq!(verify(initial, &exchanges), Verification::mismatch(1, "reply"));
    s.ledger[0].delta_paise += 1;
    assert_eq!(s.check(), Err(KernelError::Corrupt));
}

#[test]
fn scenario_validation_and_capacity_are_atomic() {
    let mut s = bank(Preset::ReviewRace);
    let original = s.clone();
    for after_ms in [0, -1, HORIZON + 1] {
        let mut scenario = Preset::Normal.compile();
        scenario.events.push(Script::Freeze {
            after_ms,
            account_id: "acct_001".into(),
        });
        assert!(apply(&mut s, Command::Install { scenario }).is_err());
        assert_eq!(original, s);
    }
    assert!(
        serde_json::from_value::<Script>(json!({"kind":"freeze","after_ms":5,"account_id":"acct_001","url":"no"}))
            .is_err()
    );
    let mut scenario = Preset::Normal.compile();
    scenario.events = vec![
        Script::Freeze {
            after_ms: 1,
            account_id: "acct_001".into()
        };
        MAX_PENDING
    ];
    apply(&mut s, Command::Install { scenario }).unwrap();
    let before = s.clone();
    assert_eq!(apply(&mut s, payment("a", 100000)), Err(KernelError::Capacity));
    assert_eq!(s, before);
}

#[test]
fn transfer_capacity_blocks_new_instructions_but_preserves_receipts() {
    let mut s = bank(Preset::Normal);
    apply(&mut s, payment("once", 1)).unwrap();
    let mut scenario = Preset::Normal.compile();
    scenario.events = vec![
        Script::CustomerTransfer {
            after_ms: 1,
            from: "acct_001".into(),
            to: "acct_002".into(),
            amount_paise: 1
        };
        MAX_TRANSFERS - 1
    ];
    apply(&mut s, Command::Install { scenario }).unwrap();
    apply(&mut s, advance(1)).unwrap();
    assert_eq!(s.transfers.len(), MAX_TRANSFERS);
    assert_eq!(balances(&s), (999000, 201000));
    s.check().unwrap();
    let full = s.clone();
    assert_eq!(apply(&mut s, payment("new", 1)), Err(KernelError::Capacity));
    assert_eq!(apply(&mut s, payment("once", 1)).unwrap().reply.body["replayed"], true);
    assert_eq!(s, full);
}

#[test]
fn importing_a_mismatched_review_or_receipt_fails() {
    let mut s = bank(Preset::ReviewRace);
    apply(&mut s, payment("pending", 100000)).unwrap();
    s.check().unwrap();
    let mut corrupt = s.clone();
    corrupt.pending[1].due_ms += 1;
    assert_eq!(corrupt.check(), Err(KernelError::Corrupt));
    let mut corrupt = s.clone();
    corrupt.receipts.get_mut("pending").unwrap().transfer.reason = Some("unknown".into());
    assert_eq!(corrupt.check(), Err(KernelError::Corrupt));
    let mut corrupt = s.clone();
    corrupt.pending[1].insertion_seq = corrupt.pending[0].insertion_seq;
    assert_eq!(corrupt.check(), Err(KernelError::Corrupt));
}
