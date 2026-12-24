use app::{actions::worlds::access, models::User};
use laravel::testing::prelude::*;
use serde_json::Value;
const MARKET: &str = "/api/v1/marketplace";
const LIBRARY: &str = "/api/v1/library";
const WORLDS: &str = "/api/v1/worlds";
const PRODUCT: &str = "/api/v1/product";
fn draft(kind: &str) -> Value {
    let config: Value = serde_json::from_str(include_str!("../examples/products/inventory.json")).unwrap();
    json!({"title":"A store","description":"Inventory race","category":"Commerce","kind":kind,"config":config})
}

#[laravel::test]
async fn catalog_pages_include_every_public_design_once(app: Application) -> laravel::Result<()> {
    let op = access::rotate(&User::factory().create().await?).await?.token;
    for kind in ["scenario", "world"] {
        let saved = app.post(LIBRARY).token(&op).json(draft(kind)).await;
        let id = saved.json()["id"].as_str().unwrap().to_string();
        app.post(format!("{LIBRARY}/{id}/publication"))
            .token(&op)
            .json(json!({}))
            .await
            .assert_ok();
    }
    for limit in [1, 2, 4, 100] {
        let mut cursor = 0;
        let mut ids = std::collections::BTreeSet::new();
        loop {
            let response = app
                .get(format!("{MARKET}?limit={limit}&cursor={cursor}"))
                .token(&op)
                .await;
            response.assert_ok();
            let page = response.json();
            let items = page["items"].as_array().unwrap();
            assert!((1..=limit).contains(&items.len()));
            for item in items {
                assert!(item.get("definition").is_none());
                assert!(ids.insert(item["id"].as_str().unwrap().to_owned()));
            }
            let Some(next) = page["next_cursor"].as_u64() else {
                break;
            };
            cursor = next;
        }
        assert_eq!(ids.len(), 2 + app::actions::marketplace::starters().len());
    }
    Ok(())
}

#[laravel::test]
async fn sharing_is_explicit_and_copies_are_independent(app: Application) -> laravel::Result<()> {
    let owner = User::factory().create().await?;
    let op = access::rotate(&owner).await?.token;
    let other = access::rotate(&User::factory().create().await?).await?.token;
    let saved = app.post(LIBRARY).token(&op).json(draft("world")).await;
    saved
        .assert_status(201)
        .assert_json(json!({"mine":true,"published":false}));
    let id = saved.json()["id"].as_str().unwrap().to_string();
    let public = format!("{MARKET}/{id}");
    let publication = format!("{LIBRARY}/{id}/publication");
    app.get(&public).token(&other).await.assert_status(404);
    app.post(format!("{public}/copies"))
        .token(&other)
        .json(json!({}))
        .await
        .assert_status(404);
    app.post(&publication)
        .token(&other)
        .json(json!({}))
        .await
        .assert_status(404);
    app.post(&publication).token(&op).json(json!({})).await.assert_ok();
    let listing = app.get(&public).token(&other).await;
    listing
        .assert_ok()
        .assert_json(json!({"mine":false,"published":true,"kind":"world"}));
    assert!(!listing.json().to_string().contains(&owner.email));
    assert!(!listing.json().to_string().contains("owner_id"));
    app.delete(format!("{LIBRARY}/{id}"))
        .token(&op)
        .await
        .assert_status(409);
    let copy = app.post(format!("{public}/copies")).token(&other).json(json!({})).await;
    copy.assert_status(201)
        .assert_json(json!({"mine":true,"published":false,"source_id":id}));
    let copied = copy.json();
    app.get(&public).token(&op).await.assert_json(json!({"copies":1}));
    app.delete(&publication).token(&other).await.assert_status(404);
    app.delete(&publication).token(&op).await.assert_ok();
    app.delete(format!("{LIBRARY}/{id}"))
        .token(&op)
        .await
        .assert_status(204);
    app.get(&public).token(&other).await.assert_status(404);
    app.get(format!("{MARKET}/{}", copied["id"].as_str().unwrap()))
        .token(&other)
        .await
        .assert_ok();
    app.post(WORLDS)
        .token(&other)
        .json(copied["definition"].clone())
        .await
        .assert_status(201);
    let scenario = app.post(LIBRARY).token(&op).json(draft("scenario")).await;
    scenario.assert_status(201);
    assert!(scenario.json()["definition"].get("collections").is_none());
    assert!(scenario.json()["definition"].get("events").is_some());
    Ok(())
}

#[laravel::test]
async fn product_world_exposes_only_public_actions_and_restores(app: Application) -> laravel::Result<()> {
    let op = access::rotate(&User::factory().create().await?).await?.token;
    let starter = app.get(format!("{MARKET}/returns")).token(&op).await;
    let world = app
        .post(WORLDS)
        .token(&op)
        .json(starter.json()["definition"].clone())
        .await;
    world.assert_status(201);
    assert!(world.json().get("product_base_url").is_some());
    let url = format!("{WORLDS}/{}", world.json()["id"].as_str().unwrap());
    let creds = app
        .post(format!("{url}/credentials"))
        .token(&op)
        .json(json!({"generation":1}))
        .await;
    let agent = creds.json()["token"].as_str().unwrap().to_string();
    let contract = format!("{url}/openapi");
    app.get(&contract).token(&agent).await.assert_status(403);
    let reply = app.get(&contract).token(&op).await;
    reply.assert_ok();
    let spec = reply.json();
    assert!(spec["paths"]["/product/actions/refund"]["post"].is_object());
    assert!(spec["paths"]["/product/actions/ship"].is_null());
    for private in [
        "ord_01",
        "sku_01",
        "guards",
        "actor_only",
        "warehouse",
        "ship\"",
        "/worlds",
    ] {
        assert!(!spec.to_string().contains(private));
    }
    app.get(MARKET).token(&agent).await.assert_status(403);
    let schema = app.get(PRODUCT).token(&agent).await;
    schema.assert_ok();
    assert_eq!(schema.json()["actions"].as_array().unwrap().len(), 1);
    assert!(!schema.json().to_string().contains("fault"));
    let call = json!({"record_id":"ord_01"});
    app.post(format!("{PRODUCT}/actions/ship"))
        .token(&agent)
        .header("Idempotency-Key", "x")
        .json(call.clone())
        .await
        .assert_status(404);
    app.post(format!("{PRODUCT}/actions/refund"))
        .token(&agent)
        .header("Idempotency-Key", "a")
        .json(call.clone())
        .await
        .assert_status(504);
    app.get(format!("{PRODUCT}/receipts?request_key=a"))
        .token(&agent)
        .await
        .assert_ok()
        .assert_json(json!({"record":{"status":"refunded"}}));
    app.post(format!("{PRODUCT}/actions/refund"))
        .token(&agent)
        .header("Idempotency-Key", "a")
        .json(call)
        .await
        .assert_ok()
        .assert_json(json!({"replayed":true}));
    app.get(format!("{PRODUCT}/records/inventory/sku_01"))
        .token(&agent)
        .await
        .assert_ok()
        .assert_json(json!({"fields":{"available":9}}));
    app.post(format!("{url}/generations/1/verifications"))
        .token(&op)
        .json(json!({}))
        .await
        .assert_ok()
        .assert_json(json!({"matched":true}));
    app.post(format!("{url}/resets"))
        .token(&op)
        .json(json!({"generation":1}))
        .await
        .assert_status(201);
    app.get(format!("{url}/generations/2/state"))
        .token(&op)
        .await
        .assert_json(json!({"product":{"data":{"collections":{"inventory":{"sku_01":{"available":7}}}}}}));
    Ok(())
}

#[laravel::test]
async fn console_routes_use_sessions_and_api_routes_require_bearers(app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;
    app.get("/worlds").await.assert_redirect();
    app.get("/login").await.assert_inertia().component("Login");
    app.get("/worlds")
        .acting_as(&user)
        .await
        .assert_inertia()
        .component("Worlds/Index");
    app.get("/marketplace")
        .acting_as(&user)
        .await
        .assert_inertia()
        .component("Worlds/Catalog");
    app.get(MARKET).acting_as(&user).await.assert_status(401);
    let w = app
        .post("/console/worlds")
        .acting_as(&user)
        .json(json!({"name":"Local","template":"banking.v1"}))
        .await;
    w.assert_status(201);
    let url = format!("/worlds/{}", w.json()["id"].as_str().unwrap());
    app.get(&url)
        .acting_as(&user)
        .await
        .assert_inertia()
        .component("Worlds/Show");
    let stranger = User::factory().create().await?;
    app.get(&url).acting_as(&stranger).await.assert_status(404);
    app.get(format!("/console{url}"))
        .acting_as(&stranger)
        .await
        .assert_status(404);
    Ok(())
}

#[laravel::test]
async fn twin_package_round_trip_and_scoped_http_client(app: Application) -> laravel::Result<()> {
    let op = access::rotate(&User::factory().create().await?).await?.token;
    let mut config: Value = serde_json::from_str(include_str!("../examples/products/refund.twin.json")).unwrap();
    let mut draft = draft("world");
    draft["config"] = config.clone();
    let saved = app.post(LIBRARY).token(&op).json(draft).await;
    saved.assert_status(201);
    let item = saved.json();
    let id = item["id"].as_str().unwrap();
    assert_eq!(item["package"]["routes"], 4);
    app.post(format!("{LIBRARY}/{id}/publication"))
        .token(&op)
        .json(json!({}))
        .await
        .assert_ok();
    let copied = app
        .post(format!("{MARKET}/{id}/copies"))
        .token(&op)
        .json(json!({}))
        .await;
    assert_eq!(copied.json()["package"], item["package"]);
    let world = app
        .post(WORLDS)
        .token(&op)
        .json(copied.json()["definition"].clone())
        .await;
    world.assert_status(201);
    let path = format!("{WORLDS}/{}", world.json()["id"].as_str().unwrap());
    let key = app
        .post(format!("{path}/credentials"))
        .token(&op)
        .json(json!({"generation":1}))
        .await;
    let token = key.json()["token"].as_str().unwrap().to_string();
    let route = "/api/v1/twin/store/v2/orders/ord_01";
    app.get(route).token(&op).await.assert_status(403);
    app.get(route).token(&token).await.assert_json(json!({"status":"paid"}));
    app.post("/api/v1/trace-checks")
        .token(&token)
        .json(json!({}))
        .await
        .assert_status(403);
    app.post(format!("{path}/resets"))
        .token(&op)
        .json(json!({"generation":1}))
        .await;
    app.get(route).token(&token).await.assert_status(401);
    config["product"]["twin"]["routes"][1]["action"] = json!("ship");
    app.post(WORLDS).token(&op).json(config).await.assert_status(422);
    Ok(())
}

#[laravel::test]
async fn all_starter_worlds_can_be_launched(app: Application) -> laravel::Result<()> {
    let token = access::rotate(&User::factory().create().await?).await?.token;
    let mut count = 0;
    for starter in app::actions::marketplace::starters()
        .into_iter()
        .filter(|s| s["kind"] == "world")
    {
        let draft = app
            .get(format!("{MARKET}/{}", starter["id"].as_str().unwrap()))
            .token(&token)
            .await;
        draft.assert_ok();
        let created = app
            .post(WORLDS)
            .token(&token)
            .json(draft.json()["definition"].clone())
            .await;
        created.assert_status(201);
        count += 1;
    }
    assert!(count >= 13);
    Ok(())
}
