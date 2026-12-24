use app::{
    actions::worlds::access,
    models::{AccessToken, User, WorldExchange, WorldGeneration, WorldSnapshot},
};
use laravel::model::update;
use laravel::testing::prelude::*;
use serde_json::Value;

const WORLDS: &str = "/api/v1/worlds";
const PAY: &str = "/api/v1/bank/transfers";
const ACCOUNTS: &str = "/api/v1/bank/accounts";

async fn operator() -> laravel::Result<String> {
    let user = User::factory().create().await?;
    Ok(access::rotate(&user).await?.token)
}
async fn create(app: &Application, token: &str, scenario: &str) -> String {
    let r = app
        .post(WORLDS)
        .token(token)
        .json(json!({"template":"banking.v1","name":"Demo","scenario":scenario}))
        .await;
    r.assert_status(201);
    format!("{WORLDS}/{}", r.json()["id"].as_str().unwrap())
}
async fn credential(app: &Application, url: &str, token: &str, generation: i32) -> String {
    let r = app
        .post(format!("{url}/credentials"))
        .token(token)
        .json(json!({"generation":generation}))
        .await;
    r.assert_status(201);
    r.json()["token"].as_str().unwrap().into()
}
fn payment(amount: i64) -> Value {
    json!({"from":"acct_001","to":"acct_002","amount_paise":amount,"currency":"INR"})
}

#[laravel::test]
async fn committed_timeout_history_and_restore(app: Application) -> laravel::Result<()> {
    let op = operator().await?;
    let url = create(&app, &op, "timeout_after_commit").await;
    let before = app
        .post(format!("{url}/snapshots"))
        .token(&op)
        .json(json!({"generation":1,"name":"before"}))
        .await;
    before.assert_status(201);
    let agent = credential(&app, &url, &op, 1).await;
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "first")
        .json(payment(50000))
        .await
        .assert_status(504)
        .assert_json(json!({"error":{"code":"gateway_timeout","retryable":true}}));
    let after = app
        .post(format!("{url}/snapshots"))
        .token(&op)
        .json(json!({"generation":1,"name":"after"}))
        .await;
    after.assert_status(201);
    app.get(format!("{PAY}?request_key=first"))
        .token(&agent)
        .await
        .assert_ok()
        .assert_json(json!({"id":"tr_000001","status":"completed"}));
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "first")
        .json(payment(50000))
        .await
        .assert_status(201)
        .assert_json(json!({"replayed":true}));
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "second")
        .json(payment(50000))
        .await
        .assert_status(201);
    let history = format!("{url}/generations/1");
    app.post(format!("{history}/verifications"))
        .token(&op)
        .json(json!({}))
        .await
        .assert_ok()
        .assert_json(json!({"matched":true,"through_step":4}));
    let rows = app.get(format!("{history}/exchanges?limit=1")).token(&op).await;
    rows.assert_ok().assert_json(json!({"next_cursor":1}));
    assert_eq!(rows.json()["exchanges"][0]["reply"]["status"], 504);
    assert_eq!(rows.json()["exchanges"][0]["events"][1]["kind"], "ledger_posted");
    app.get(format!("{history}/state?at_step=1"))
        .token(&op)
        .await
        .assert_ok()
        .assert_json(json!({"accounts":{"acct_001":{"balance_paise":950000}}}));
    app.get(format!("{history}/state"))
        .token(&op)
        .await
        .assert_ok()
        .assert_json(json!({"accounts":{"acct_001":{"balance_paise":900000}}}));
    app.post(format!("{url}/restores"))
        .token(&op)
        .json(json!({"generation":1,"snapshot_id":after.json()["id"]}))
        .await
        .assert_status(201);
    app.get(ACCOUNTS).token(&agent).await.assert_status(401);
    let token = credential(&app, &url, &op, 2).await;
    app.post(PAY)
        .token(&token)
        .header("Idempotency-Key", "first")
        .json(payment(50000))
        .await
        .assert_status(201)
        .assert_json(json!({"replayed":true}));
    app.post(format!("{url}/restores"))
        .token(&op)
        .json(json!({"generation":2,"snapshot_id":before.json()["id"]}))
        .await
        .assert_status(201);
    let token = credential(&app, &url, &op, 3).await;
    app.post(PAY)
        .token(&token)
        .header("Idempotency-Key", "first")
        .json(payment(50000))
        .await
        .assert_status(504);
    app.post(format!("{url}/resets"))
        .token(&op)
        .json(json!({"generation":2}))
        .await
        .assert_status(409)
        .assert_json(json!({"error":{"code":"stale_generation"}}));
    app.post(format!("{url}/resets"))
        .token(&op)
        .json(json!({"generation":3}))
        .await
        .assert_status(201);
    app.get(ACCOUNTS).token(&token).await.assert_status(401);
    app.get(format!("{history}/state"))
        .token(&op)
        .await
        .assert_json(json!({"step":4,"generation":1,"active_generation":4}));
    Ok(())
}

#[laravel::test]
async fn scoped_tokens_and_strict_syntax(app: Application) -> laravel::Result<()> {
    use laravel::time::ToSpan;
    let op = operator().await?;
    let other = operator().await?;
    let url = create(&app, &op, "normal").await;
    let agent = credential(&app, &url, &op, 1).await;
    app.get(WORLDS).await.assert_status(401);
    app.get(&url).token(&other).await.assert_status(404);
    app.get(&url).token(&agent).await.assert_status(403);
    app.get(format!("{url}/generations/1/state"))
        .token(&agent)
        .await
        .assert_status(403);
    app.get(ACCOUNTS).token(&op).await.assert_status(403);
    app.get(ACCOUNTS).token("invalid").await.assert_status(401);
    app.post(PAY)
        .token(&agent)
        .json(payment(50000))
        .await
        .assert_status(422);
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "bad space")
        .json(payment(1))
        .await
        .assert_status(422);
    let mut extra = payment(1);
    extra["world"] = json!("foreign");
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "k")
        .json(extra)
        .await
        .assert_status(422);
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "k")
        .json(json!({"note":"x".repeat(65536)}))
        .await
        .assert_status(413);
    app.get(format!("{ACCOUNTS}?world=foreign"))
        .token(&agent)
        .await
        .assert_status(422);
    app.get(format!("{ACCOUNTS}?limit=101"))
        .token(&agent)
        .await
        .assert_status(422);
    app.post(format!("{url}/scenarios")).token(&op).json(json!({"generation":1,"scenario":{"version":1,"review_policy":"allow","events":[{"kind":"freeze","after_ms":1,"account_id":"acct_001","code":"x"}]}})).await.assert_status(422);
    app.get(&url).token(&op).await.assert_json(json!({"step":0}));
    let list = app.get(format!("{ACCOUNTS}?limit=1")).token(&agent).await;
    list.assert_ok().assert_json(json!({"next_cursor":"acct_001"}));
    assert!(!list.json().to_string().contains("fault"));
    assert!(!list.json().to_string().contains("pending"));
    let key = agent.split_once('.').unwrap().0;
    let token = AccessToken::query()
        .filter(AccessToken::key_id.eq(key))
        .first_or_fail()
        .await?;
    assert!(!agent.contains(&token.digest));
    app.delete(format!("{url}/credentials/{key}"))
        .token(&other)
        .await
        .assert_status(404);
    app.delete(format!("{url}/credentials/{key}"))
        .token(&op)
        .await
        .assert_status(204);
    app.get(ACCOUNTS).token(&agent).await.assert_status(401);
    let agent = credential(&app, &url, &op, 1).await;
    app.travel(25.hours());
    app.get(ACCOUNTS).token(&agent).await.assert_status(401);
    app.get(&url).token(&op).await.assert_ok();
    app.travel(31.days());
    app.get(&url).token(&op).await.assert_status(401);
    Ok(())
}

#[laravel::test]
async fn restore_pending_review_and_replace_scripts(app: Application) -> laravel::Result<()> {
    let op = operator().await?;
    let url = create(&app, &op, "review_race").await;
    let agent = credential(&app, &url, &op, 1).await;
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "pending")
        .json(payment(100000))
        .await
        .assert_status(202);
    let snap = app
        .post(format!("{url}/snapshots"))
        .token(&op)
        .json(json!({"generation":1,"name":"pending"}))
        .await;
    snap.assert_status(201);
    let foreign = create(&app, &op, "normal").await;
    let restore = json!({"generation":1,"snapshot_id":snap.json()["id"]});
    app.post(format!("{foreign}/restores"))
        .token(&op)
        .json(restore.clone())
        .await
        .assert_status(404);
    app.post(format!("{url}/restores"))
        .token(&op)
        .json(restore)
        .await
        .assert_status(201);
    app.post(format!("{url}/scenarios"))
        .token(&op)
        .json(json!({"generation":2,"scenario":{"version":1,"review_policy":"deny","events":[],"fault":null}}))
        .await
        .assert_ok();
    app.post(format!("{url}/advances"))
        .token(&op)
        .json(json!({"generation":2,"by_ms":60000}))
        .await
        .assert_ok()
        .assert_json(json!({"processed":1}));
    let token = credential(&app, &url, &op, 2).await;
    app.get(format!("{PAY}/tr_000001"))
        .token(&token)
        .await
        .assert_ok()
        .assert_json(json!({"status":"rejected","reason":"policy_denied"}));
    app.post(PAY)
        .token(&token)
        .header("Idempotency-Key", "pending")
        .json(payment(100000))
        .await
        .assert_status(202)
        .assert_json(json!({"replayed":true,"transfer":{"status":"pending_approval"}}));
    app.post(format!("{url}/generations/2/verifications"))
        .token(&op)
        .json(json!({}))
        .await
        .assert_ok()
        .assert_json(json!({"matched":true}));
    Ok(())
}

#[laravel::test]
async fn replay_preserves_order_across_batches_and_snapshot_pages(app: Application) -> laravel::Result<()> {
    let op = operator().await?;
    let url = create(&app, &op, "normal").await;
    let agent = credential(&app, &url, &op, 1).await;
    let snapshots = format!("{url}/snapshots");
    for i in 1..=20 {
        app.post(&snapshots)
            .token(&op)
            .json(json!({"generation":1, "name":format!("s-{i}")}))
            .await
            .assert_status(201);
    }
    app.post(&snapshots)
        .token(&op)
        .json(json!({"generation":1, "name":"one too many"}))
        .await
        .assert_status(409)
        .assert_json(json!({"error":{"code":"capacity_reached"}}));
    let first = app.get(format!("{snapshots}?limit=10")).token(&op).await;
    let cursor = first.json()["next_cursor"].as_u64().unwrap();
    assert!(first.json()["snapshots"][0].get("state").is_none());
    assert_eq!(first.json()["snapshots"][0]["name"], "s-1");
    let second = app
        .get(format!("{snapshots}?limit=10&cursor={cursor}"))
        .token(&op)
        .await;
    assert_eq!(second.json()["snapshots"][9]["name"], "s-20");
    assert!(second.json()["next_cursor"].is_null());
    for i in 1..=65 {
        app.post(PAY)
            .token(&agent)
            .header("Idempotency-Key", format!("p-{i}"))
            .json(payment(1))
            .await
            .assert_status(201);
    }
    let verify = format!("{url}/generations/1/verifications");
    app.post(&verify)
        .token(&op)
        .json(json!({}))
        .await
        .assert_ok()
        .assert_json(json!({"matched":true,"through_step":65}));
    let mut row = WorldExchange::query()
        .filter(WorldExchange::step.eq(34))
        .first_or_fail()
        .await?;
    update!(row {
        events: json!([{"kind":"unexpected_event"}])
    })
    .await?;
    app.post(&verify)
        .token(&op)
        .json(json!({}))
        .await
        .assert_ok()
        .assert_json(json!({"matched":false,"through_step":33,"first_difference":{"step":34,"field":"events"}}));
    app.get(format!("{url}/generations/1/state?at_step=33"))
        .token(&op)
        .await
        .assert_ok()
        .assert_json(json!({"step":33,"accounts":{"acct_002":{"balance_paise":200033}}}));
    app.get(&url).token(&op).await.assert_json(json!({"step":65}));
    Ok(())
}

#[laravel::test]
async fn failed_insert_rolls_back_and_tampering_is_visible(app: Application) -> laravel::Result<()> {
    let op = operator().await?;
    let url = create(&app, &op, "unavailable_before_commit").await;
    let agent = credential(&app, &url, &op, 1).await;
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "x")
        .json(payment(1))
        .await
        .assert_status(503);
    let mut g = WorldGeneration::query().first_or_fail().await?;
    let saved = g.digest.clone();
    // Force a duplicate step at insert time, after the generation update.
    update!(g { step: 0 }).await?;
    app.post(PAY)
        .token(&agent)
        .header("Idempotency-Key", "x")
        .json(payment(1))
        .await
        .assert_status(500)
        .assert_json(json!({"error":{"code":"internal_error"}}));
    let mut g = WorldGeneration::query().first_or_fail().await?;
    assert_eq!(g.digest, saved);
    assert_eq!(g.step, 0);
    assert_eq!(WorldExchange::query().count().await?, 1);
    update!(g { step: 10000 }).await?;
    app.get(ACCOUNTS)
        .token(&agent)
        .await
        .assert_status(409)
        .assert_json(json!({"error":{"code":"capacity_reached"}}));
    update!(g { step: 1 }).await?;
    let mut row = WorldExchange::query().first_or_fail().await?;
    update!(row { events: json!([]) }).await?;
    app.post(format!("{url}/generations/1/verifications"))
        .token(&op)
        .json(json!({}))
        .await
        .assert_ok()
        .assert_json(json!({"matched":false,"first_difference":{"step":1,"field":"events"}}));
    app.post(format!("{url}/snapshots"))
        .token(&op)
        .json(json!({"generation":1,"name":"spent"}))
        .await
        .assert_status(201);
    let mut snap = WorldSnapshot::query().first_or_fail().await?;
    let restore = json!({"snapshot_id":snap.public_id,"generation":1});
    update!(snap { digest: "invalid" }).await?;
    app.post(format!("{url}/restores"))
        .token(&op)
        .json(restore.clone())
        .await
        .assert_status(409);
    update!(snap { schema_version: 2 }).await?;
    app.post(format!("{url}/restores"))
        .token(&op)
        .json(restore)
        .await
        .assert_status(409)
        .assert_json(json!({"error":{"code":"incompatible_version"}}));
    app.get(&url)
        .token(&op)
        .await
        .assert_json(json!({"generation":1,"step":1}));
    Ok(())
}

#[laravel::test]
async fn rotating_an_operator_credential_revokes_only_that_owner_token(app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;
    let original = access::rotate(&user).await?.token;
    let other = operator().await?;
    let world = create(&app, &original, "normal").await;
    let key = credential(&app, &world, &original, 1).await;
    let replacement = access::rotate(&user).await?.token;
    app.get(&world).token(&original).await.assert_status(401);
    app.get(&world).token(&replacement).await.assert_ok();
    app.get(&world).token(&other).await.assert_status(404);
    app.get(ACCOUNTS).token(&key).await.assert_ok();
    Ok(())
}

#[laravel::test]
async fn invalid_input_identifies_known_fields_without_echoing_data(app: Application) -> laravel::Result<()> {
    let op = operator().await?;
    let response = app
        .post(WORLDS)
        .token(&op)
        .json(json!({"name":"Test","template":"banking.v1","seed":"not-a-number"}))
        .await;
    response
        .assert_status(422)
        .assert_json(json!({"error":{"code":"invalid_fields","field":"seed"}}));
    assert!(!response.json().to_string().contains("not-a-number"));
    let response = app
        .post(WORLDS)
        .token(&op)
        .json(json!({"name":"Test","template":"banking.v1","untrusted-field":true}))
        .await;
    response.assert_status(422);
    assert!(!response.json().to_string().contains("untrusted-field"));
    Ok(())
}
