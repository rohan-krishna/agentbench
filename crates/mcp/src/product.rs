use super::*;
use rmcp::{
    ErrorData, RoleServer,
    model::{CallToolRequestParams, CallToolResponse, ListToolsResult, PaginatedRequestParams, Tool},
    service::RequestContext,
};

pub struct Product(pub Bridge);

fn ident(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}
fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Tool {
    serde_json::from_value(json!({"name":name,"description":description,"inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false}})).expect("fixed tool schema")
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    collection: String,
    id: Option<String>,
    after_id: Option<String>,
    limit: Option<u32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Write {
    record_id: String,
    request_key: String,
    #[serde(default)]
    inputs: serde_json::Map<String, Value>,
}
impl Product {
    async fn dispatch(&self, name: &str, args: Value) -> Option<CallToolResult> {
        let b = &self.0;
        let get = |path: &str| b.client.get(format!("{}{path}", b.base));
        let req = match name {
            "describe_product" if args == json!({}) => get(""),
            "find_receipt" => get("/receipts").query(&serde_json::from_value::<Key>(args).ok()?),
            "get_record" | "list_records" => {
                let r: Read = serde_json::from_value(args).ok()?;
                if !ident(&r.collection) {
                    return None;
                }
                let path = format!("/records/{}", r.collection);
                match (name, r.id) {
                    ("get_record", Some(id)) if ident(&id) && r.after_id.is_none() && r.limit.is_none() => {
                        get(&format!("{path}/{id}"))
                    }
                    ("list_records", None) => get(&path).query(&Accounts {
                        after_id: r.after_id,
                        limit: r.limit,
                    }),
                    _ => return None,
                }
            }
            _ => {
                let action = name.strip_prefix("run_").filter(|s| ident(s))?;
                let w: Write = serde_json::from_value(args).ok()?;
                if !ident(&w.record_id)
                    || !(1..=96).contains(&w.request_key.len())
                    || !w
                        .request_key
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                {
                    return None;
                }
                b.client
                    .post(format!("{}/actions/{action}", b.base))
                    .header("Idempotency-Key", w.request_key)
                    .json(&json!({"record_id":w.record_id,"inputs":w.inputs}))
            }
        };
        Some(b.send(req).await)
    }
}
impl ServerHandler for Product {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build()).with_instructions("Simulated product. Use one request_key per logical write. Discovery reads the public schema and records a step.")
    }
    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let b = &self.0;
        let result = b.send(b.client.get(&b.base)).await;
        let schema = result.structured_content.unwrap_or_default();
        let actions = schema["actions"].as_array().ok_or_else(|| {
            ErrorData::internal_error(
                "Could not read public product schema. Check the local server and agent credential.",
                None,
            )
        })?;
        let id = json!({"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"});
        let key = json!({"type":"string","pattern":"^[A-Za-z0-9._-]{1,96}$"});
        let mut tools = vec![
            tool(
                "describe_product",
                "Discover public actions and collection fields.",
                json!({}),
                &[],
            ),
            tool(
                "list_records",
                "List records in a collection.",
                json!({"collection":id,"limit":{"type":"integer","minimum":1,"maximum":100},"after_id":id}),
                &["collection"],
            ),
            tool(
                "get_record",
                "Read the current record.",
                json!({"collection":id,"id":id}),
                &["collection", "id"],
            ),
            tool(
                "find_receipt",
                "Look up the original result by request key.",
                json!({"request_key":key}),
                &["request_key"],
            ),
        ];
        for a in actions {
            let Some(name) = a["name"].as_str().filter(|s| ident(s)) else {
                continue;
            };
            let mut props = json!({});
            let mut keys = vec![];
            if let Some(fields) = a["inputs"].as_object() {
                for (k, t) in fields {
                    keys.push(k);
                    props[k] = json!({"type":t});
                }
            }
            let mut required = vec!["record_id", "request_key"];
            if !keys.is_empty() {
                required.push("inputs");
            }
            let desc = format!(
                "{} {} record ID in {}.",
                a["description"].as_str().unwrap_or_default(),
                if a["create"] == true { "New" } else { "Existing" },
                a["collection"].as_str().unwrap_or_default()
            );
            tools.push(tool(&format!("run_{name}"),&desc,json!({"record_id":id,"request_key":key,"inputs":{"type":"object","additionalProperties":false,"properties":props,"required":keys}}),&required));
        }
        Ok(ListToolsResult::with_all_items(tools))
    }
    async fn call_tool(
        &self,
        req: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        Ok(self
            .dispatch(&req.name, Value::Object(req.arguments.unwrap_or_default()))
            .await
            .unwrap_or_else(|| error("invalid_fields"))
            .into())
    }
}
