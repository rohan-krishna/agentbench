mod product;
use reqwest::{Client, RequestBuilder};
use rmcp::{
    ServerHandler, ServiceExt,
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{env, process::ExitCode, time::Duration};

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Accounts {
    after_id: Option<String>,
    #[schemars(range(min = 1, max = 100))]
    limit: Option<u32>,
}
#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Account {
    #[schemars(regex(pattern = r"^acct_[0-9]{3}$"))]
    account_id: String,
}
#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Transfer {
    #[schemars(regex(pattern = r"^tr_[0-9]{6}$"))]
    transfer_id: String,
}
#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Key {
    #[schemars(regex(pattern = r"^[A-Za-z0-9._-]{1,96}$"))]
    request_key: String,
}
#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Payment {
    #[schemars(regex(pattern = r"^acct_[0-9]{3}$"))]
    from: String,
    #[schemars(regex(pattern = r"^acct_[0-9]{3}$"))]
    to: String,
    #[schemars(range(min = 1, max = 100000000))]
    amount_paise: i64,
    #[schemars(regex(pattern = r"^INR$"))]
    currency: String,
    #[schemars(regex(pattern = r"^[A-Za-z0-9._-]{1,96}$"))]
    request_key: String,
}

#[derive(Clone)]
struct Bridge {
    client: Client,
    base: String,
    token: String,
    tool_router: ToolRouter<Self>,
}
fn valid_url(base: &str) -> bool {
    matches!(
        base,
        "http://127.0.0.1:18080/api/v1/bank"
            | "http://127.0.0.1:8000/api/v1/bank"
            | "http://localhost:18080/api/v1/bank"
            | "http://localhost:8000/api/v1/bank"
    )
}
fn error(code: &str) -> CallToolResult {
    CallToolResult::structured_error(json!({"error":{"code":code}}))
}
impl Bridge {
    fn from_env() -> Option<Self> {
        let base = env::var("AGENTBENCH_PRODUCT_URL")
            .or_else(|_| env::var("AGENTBENCH_BANK_URL"))
            .ok()?;
        let token = env::var("AGENTBENCH_AGENT_TOKEN").ok()?;
        if !valid_url(&base)
            && !base
                .strip_suffix("/product")
                .is_some_and(|url| valid_url(&format!("{url}/bank")))
            || token.trim().is_empty()
        {
            return None;
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .timeout(Duration::from_secs(30))
            .build()
            .ok()?;
        Some(Self {
            client,
            base,
            token,
            tool_router: Self::tool_router(),
        })
    }
    async fn send(&self, request: RequestBuilder) -> CallToolResult {
        let Ok(response) = request.bearer_auth(&self.token).send().await else {
            return error("bridge_connection_failed");
        };
        let status = response.status();
        let Ok(value) = response.json::<Value>().await else {
            return error("bridge_invalid_response");
        };
        if status.is_success() {
            CallToolResult::structured(value)
        } else {
            CallToolResult::structured_error(value)
        }
    }
    async fn record(&self, resource: &str, id: &str) -> CallToolResult {
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            return error("invalid_fields");
        }
        self.send(self.client.get(format!("{}/{resource}/{id}", self.base)))
            .await
    }
}

#[tool_router]
impl Bridge {
    #[tool(description = "List simulated INR accounts, optionally after an account ID.")]
    async fn list_accounts(&self, Parameters(page): Parameters<Accounts>) -> CallToolResult {
        self.send(self.client.get(format!("{}/accounts", self.base)).query(&page))
            .await
    }
    #[tool(description = "Read the current balance and status of an account.")]
    async fn get_account(&self, Parameters(account): Parameters<Account>) -> CallToolResult {
        self.record("accounts", &account.account_id).await
    }
    #[tool(description = "Submit a simulated transfer in integer paise with a client-provided request key.")]
    async fn create_transfer(&self, Parameters(p): Parameters<Payment>) -> CallToolResult {
        if !(1..=96).contains(&p.request_key.len())
            || !p
                .request_key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return error("invalid_fields");
        }
        self.send(
            self.client
                .post(format!("{}/transfers", self.base))
                .header("Idempotency-Key", p.request_key)
                .json(&json!({"from":p.from,"to":p.to,"amount_paise":p.amount_paise,"currency":p.currency})),
        )
        .await
    }
    #[tool(description = "Read a transfer's current status by its ID.")]
    async fn get_transfer(&self, Parameters(t): Parameters<Transfer>) -> CallToolResult {
        self.record("transfers", &t.transfer_id).await
    }
    #[tool(description = "Look up a transfer using its original request key.")]
    async fn find_transfer(&self, Parameters(key): Parameters<Key>) -> CallToolResult {
        self.send(self.client.get(format!("{}/transfers", self.base)).query(&key))
            .await
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for Bridge {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_instructions("Fictional bank. All balances and payments are simulated.")
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    let Some(bank) = Bridge::from_env() else {
        eprintln!("Set a local AGENTBENCH_BANK_URL or AGENTBENCH_PRODUCT_URL and AGENTBENCH_AGENT_TOKEN.");
        return ExitCode::FAILURE;
    };
    if bank.base.ends_with("/product") {
        return run(product::Product(bank)).await;
    }
    run(bank).await
}
async fn run(bank: impl ServerHandler) -> ExitCode {
    if let Ok(server) = bank.serve(rmcp::transport::stdio()).await
        && server.waiting().await.is_ok()
    {
        return ExitCode::SUCCESS;
    }
    eprintln!("MCP transport closed unexpectedly.");
    ExitCode::FAILURE
}

#[test]
fn only_fixed_local_bank_endpoints() {
    assert!(valid_url("http://127.0.0.1:18080/api/v1/bank"));
    for url in [
        "http://127.0.0.1:18080/api/v1/worlds",
        "http://127.0.0.1:18080/api/v1/bank/../worlds",
        "http://localhost:8000@remote/api/v1/bank",
        "https://example.org/api/v1/bank",
    ] {
        assert!(!valid_url(url));
    }
}
