use crate::actions::worlds::{
    self, Problem,
    access::{self, Principal},
    invalid,
};
use crate::models::User;
use agentbench_simulation::Reply;
use laravel::prelude::*;
use serde::de::DeserializeOwned;
use serde_json::json;

pub fn respond(reply: Reply) -> Response {
    if reply.status == 204 {
        return ().with_status(204).with_header("cache-control", "no-store");
    }
    Json(reply.body)
        .with_status(reply.status)
        .with_header("cache-control", "no-store")
}

pub async fn run(action: impl Future<Output = laravel::Result<Reply>>) -> Response {
    let reply = match action.await {
        Ok(r) => r,
        Err(e) => match e.downcast_ref::<Problem>() {
            Some(problem) => problem.0.clone(),
            None => internal(),
        },
    };
    respond(reply)
}
pub fn internal() -> Reply {
    let correlation_id = laravel::str::uuid().to_string();
    tracing::error!(%correlation_id,"World operation failed");
    Reply::error(500, "internal_error", "The operation could not be completed.")
}

pub async fn operator(request: &Request) -> laravel::Result<Principal> {
    if request.path().starts_with("/console/") {
        let user: User = request.user().await?.ok_or_else(access::unauthorized)?;
        return Ok(Principal::session(&user));
    }
    Principal::bearer(request.bearer_token(), access::OPERATOR).await
}

// Keep JSON booleans, integer amounts, opaque keys and unknown fields exact across transports.
pub fn body<T: DeserializeOwned>(request: &Request) -> laravel::Result<T> {
    let bytes = request.content().ok_or_else(|| invalid("body"))?;
    if bytes.len() > 65536 {
        return Err(worlds::problem(413, "body_too_large", "Request exceeds 64 KiB."));
    }
    if !request.header("content-type").is_some_and(|v| {
        v.split(';')
            .next()
            .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"))
    }) {
        return Err(invalid("content_type"));
    }
    let mut deserializer = serde_json::Deserializer::from_slice(bytes);
    let value = serde_path_to_error::deserialize(&mut deserializer).map_err(|error| {
        // Only echo schema terms. Other map keys may contain user-entered data.
        let field = error.path().iter().rev().find_map(|segment| match segment {
            serde_path_to_error::Segment::Map { key }
                if matches!(
                    key.as_str(),
                    "name"
                        | "template"
                        | "seed"
                        | "account_count"
                        | "approval_threshold_paise"
                        | "start_at"
                        | "generation"
                        | "by_ms"
                        | "amount_paise"
                        | "currency"
                        | "script"
                        | "scenario"
                        | "events"
                        | "product"
                        | "collections"
                        | "actions"
                        | "inputs"
                        | "changes"
                        | "guards"
                        | "follow_up"
                ) =>
            {
                Some(key.as_str())
            }
            _ => None,
        });
        invalid(field.unwrap_or("body"))
    })?;
    deserializer.end().map_err(|_| invalid("body"))?;
    Ok(value)
}

pub fn query<T: DeserializeOwned>(request: &Request) -> laravel::Result<T> {
    let url = request.full_url();
    let value = url.split_once('?').map_or("", |(_, query)| query);
    serde_urlencoded::from_str(value).map_err(|_| invalid("query"))
}

pub fn limit(value: Option<u32>) -> laravel::Result<u32> {
    let n = value.unwrap_or(25);
    if !(1..=100).contains(&n) {
        return Err(invalid("limit"));
    }
    Ok(n)
}
pub fn bank_url(request: &Request) -> String {
    let origin = request.origin();
    let host = origin.strip_prefix("http://").unwrap_or_default();
    if host
        .split(':')
        .next()
        .is_some_and(|name| matches!(name, "127.0.0.1" | "localhost"))
        && !host.contains(['@', '/'])
    {
        format!("{origin}/api/v1/bank")
    } else {
        "http://127.0.0.1:8000/api/v1/bank".into()
    }
}
pub fn ok(body: impl serde::Serialize) -> Reply {
    Reply::new(200, json!(body))
}
