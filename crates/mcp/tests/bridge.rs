use rmcp::{ServiceExt, model::CallToolRequestParams, transport::TokioChildProcess};
use serde_json::{Value, json};
use std::env;
use tokio::process::Command;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn bridge(url: &str, token: &str) -> Result<TokioChildProcess> {
    let mut command = Command::new(env!("CARGO_BIN_EXE_agentbench-mcp"));
    command
        .env_clear()
        .env("AGENTBENCH_BANK_URL", url)
        .env("AGENTBENCH_AGENT_TOKEN", token);
    Ok(TokioChildProcess::new(command)?)
}
fn call(name: &'static str, params: Value) -> CallToolRequestParams {
    CallToolRequestParams::new(name).with_arguments(params.as_object().unwrap().clone())
}
#[tokio::test]
async fn discover_only_five_strict_bank_tools() -> Result<()> {
    let client = ().serve(bridge("http://127.0.0.1:18080/api/v1/bank", "unused")?).await?;
    let tools = client.list_all_tools().await?;
    let mut names = tools.iter().map(|t| t.name.as_ref()).collect::<Vec<_>>();
    names.sort();
    assert_eq!(
        names,
        [
            "create_transfer",
            "find_transfer",
            "get_account",
            "get_transfer",
            "list_accounts"
        ]
    );
    for tool in tools {
        assert_eq!(tool.input_schema["additionalProperties"], false);
    }
    let invalid = client
        .call_tool(call("list_accounts", json!({"world_id":"forbidden"})))
        .await;
    assert!(invalid.is_err() || invalid.unwrap().is_error == Some(true));
    println!("Negotiated {:?}", client.peer_info().unwrap().protocol_version);
    client.cancel().await?;
    Ok(())
}

#[tokio::test]
#[ignore = "requires the isolated local server and an operator token"]
async fn rest_and_stdio_observe_the_same_world() -> Result<()> {
    let base = env::var("AGENTBENCH_URL")?;
    assert!(matches!(
        base.as_str(),
        "http://127.0.0.1:18080" | "http://127.0.0.1:8000"
    ));
    let operator = env::var("AGENTBENCH_OPERATOR_TOKEN")?;
    let http = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let post = |url: &str, data: Value| http.post(url).bearer_auth(&operator).json(&data).send();
    let world: Value = post(
        &format!("{base}/api/v1/worlds"),
        json!({"name":"REST and MCP","template":"banking.v1","scenario":"timeout_after_commit"}),
    )
    .await?
    .error_for_status()?
    .json()
    .await?;
    let url = format!("{base}/api/v1/worlds/{}", world["id"].as_str().unwrap());
    let bank = format!("{base}/api/v1/bank");
    let creds = format!("{url}/credentials");
    let cred: Value = post(&creds, json!({"generation":1}))
        .await?
        .error_for_status()?
        .json()
        .await?;
    let agent = cred["token"].as_str().unwrap();
    let client = ().serve(bridge(&bank, agent)?).await?;
    let pay = json!({"request_key":"demo-001","from":"acct_001","to":"acct_002","amount_paise":50000,"currency":"INR"});
    let timeout = client.call_tool(call("create_transfer", pay.clone())).await?;
    assert_eq!(timeout.is_error, Some(true));
    assert_eq!(timeout.structured_content.unwrap()["error"]["code"], "gateway_timeout");
    let found = client
        .call_tool(call("find_transfer", json!({"request_key":"demo-001"})))
        .await?;
    let rest: Value = http
        .get(format!("{bank}/transfers?request_key=demo-001"))
        .bearer_auth(agent)
        .send()
        .await?
        .json()
        .await?;
    assert_eq!(rest["id"], "tr_000001");
    assert_eq!(found.structured_content.unwrap(), rest);
    client.cancel().await?;
    let client = ().serve(bridge(&bank, agent)?).await?;
    let retry = client.call_tool(call("create_transfer", pay.clone())).await?;
    assert_eq!(retry.structured_content.unwrap()["replayed"], true);
    let mut body = pay;
    body.as_object_mut().unwrap().remove("request_key");
    http.post(format!("{bank}/transfers"))
        .bearer_auth(agent)
        .header("Idempotency-Key", "from-rest")
        .json(&body)
        .send()
        .await?
        .error_for_status()?;
    let transfer = client
        .call_tool(call("get_transfer", json!({"transfer_id":"tr_000002"})))
        .await?;
    assert_eq!(transfer.structured_content.unwrap()["status"], "completed");
    http.delete(format!("{creds}/{}", cred["key_id"].as_str().unwrap()))
        .bearer_auth(operator)
        .send()
        .await?
        .error_for_status()?;
    let revoked = client.call_tool(call("list_accounts", json!({}))).await?;
    assert_eq!(revoked.is_error, Some(true));
    assert_eq!(
        revoked.structured_content.unwrap()["error"]["code"],
        "invalid_credentials"
    );
    client.cancel().await?;
    Ok(())
}

#[tokio::test]
#[ignore = "requires the isolated local server and an operator token"]
async fn product_tools_follow_the_public_schema() -> Result<()> {
    let base = env::var("AGENTBENCH_URL")?;
    assert!(matches!(
        base.as_str(),
        "http://127.0.0.1:18080" | "http://127.0.0.1:8000"
    ));
    let op = env::var("AGENTBENCH_OPERATOR_TOKEN")?;
    let http = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    for (config, action, id, inputs, status) in [
        (
            include_str!("../../../examples/products/orders.json"),
            "refund",
            "ord_01",
            json!({}),
            504,
        ),
        (
            include_str!("../../../examples/products/inventory.json"),
            "reserve",
            "sku_01",
            json!({"quantity":1}),
            200,
        ),
    ] {
        let w: Value = http
            .post(format!("{base}/api/v1/worlds"))
            .bearer_auth(&op)
            .json(&serde_json::from_str::<Value>(config)?)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let path = format!("{base}/api/v1/worlds/{}", w["id"].as_str().unwrap());
        let c: Value = http
            .post(format!("{path}/credentials"))
            .bearer_auth(&op)
            .json(&json!({"generation":1}))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let token = c["token"].as_str().unwrap();
        let mut command = Command::new(env!("CARGO_BIN_EXE_agentbench-mcp"));
        command
            .env_clear()
            .env("AGENTBENCH_PRODUCT_URL", format!("{base}/api/v1/product"))
            .env("AGENTBENCH_AGENT_TOKEN", token);
        let client = ().serve(TokioChildProcess::new(command)?).await?;
        let tools = client.list_all_tools().await?;
        assert!(
            !tools
                .iter()
                .any(|t| t.name == "run_ship" || t.name == "create_transfer")
        );
        let name = if action == "refund" {
            "run_refund"
        } else {
            "run_reserve"
        };
        let tool = tools.iter().find(|t| t.name == name).unwrap();
        if action == "reserve" {
            assert_eq!(
                tool.input_schema["properties"]["inputs"]["properties"]["quantity"]["type"],
                "integer"
            );
        }
        let data = json!({"record_id":id,"request_key":"abc","inputs":inputs});
        let first = client.call_tool(call(name, data.clone())).await?;
        assert_eq!(first.is_error.unwrap_or(false), status == 504);
        let retry = client.call_tool(call(name, data)).await?;
        assert_eq!(retry.structured_content.unwrap()["replayed"], true);
        let lookup = client
            .call_tool(call("find_receipt", json!({"request_key":"abc"})))
            .await?;
        assert_eq!(lookup.structured_content.unwrap()["invocation"]["action"], action);
        let collection = if action == "refund" { "orders" } else { "items" };
        let records = client
            .call_tool(call("list_records", json!({"collection":collection,"limit":1})))
            .await?;
        assert_eq!(records.structured_content.unwrap()["records"][0]["id"], id);
        let record = client
            .call_tool(call("get_record", json!({"collection":collection,"id":id})))
            .await?;
        assert_eq!(record.structured_content.unwrap()["id"], id);
        client.cancel().await?;
    }
    Ok(())
}
