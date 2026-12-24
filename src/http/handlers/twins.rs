use super::simulation::*;
use crate::actions::worlds::{
    self,
    access::{AGENT, Principal},
    invalid,
};
use agentbench_simulation::{self as sim, Assertion, Command, HttpCall, Reply, WorldConfig};
use laravel::prelude::*;
use serde::Deserialize;
use serde_json::json;

pub async fn dispatch(Params((service, path)): Params<(String, String)>, request: Request) -> Response {
    run(async {
        let p = Principal::bearer(request.bearer_token().or_else(|| request.header("x-api-key")), AGENT).await?;
        let method = request.method().to_string();
        let write = matches!(method.as_str(), "PUT" | "POST" | "PATCH" | "DELETE");
        let payload = if write && request.content().is_some_and(|v| !v.is_empty()) {
            body(&request)?
        } else {
            json!(null)
        };
        let key = write.then(|| {
            request
                .header("idempotency-key")
                .map(str::to_owned)
                .unwrap_or_else(|| laravel::str::uuid().to_string())
        });
        let call = HttpCall {
            service,
            path: format!("/{path}"),
            method,
            body: payload,
            query: query(&request)?,
            key,
        };
        worlds::agent(&p, Command::Http { request: call }).await
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Trace {
    config: WorldConfig,
    steps: Vec<Step>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    request: Option<HttpCall>,
    advance_ms: Option<i64>,
    status: Option<u16>,
    body: Option<serde_json::Value>,
    #[serde(default)]
    assertions: Vec<Assertion>,
}

pub async fn store(request: Request) -> Response {
    run(async {
        operator(&request).await?;
        let Trace { config, steps } = body(&request)?;
        if !(1..=64).contains(&steps.len()) {
            return Err(invalid("steps"));
        }
        let mut state = sim::seed(&config).map_err(worlds::kernel)?;
        let mut results = vec![];
        for (i, s) in steps.into_iter().enumerate() {
            let command = match (s.request, s.advance_ms) {
                (Some(mut call), None) if s.status.is_some() => {
                    if call.method != "GET" && call.key.is_none() {
                        call.key = Some(format!("trace-{i}"))
                    }
                    Command::Http { request: call }
                }
                (None, Some(by_ms)) => Command::Advance { by_ms },
                _ => return Err(invalid("steps")),
            };
            let result = sim::apply(&mut state, command);
            let outcome = match result {
                Ok(outcome) => outcome,
                Err(e) => {
                    return Ok(Reply::new(
                        200,
                        json!({"matched":false,"step":i+1,"error":format!("{e:?}"),"results":results}),
                    ));
                }
            };
            let reply = outcome.reply;
            if s.status == Some(409)
                && (200..300).contains(&reply.status)
                && let Some(proposal) = outcome.events.iter().find_map(|event| suggest(&state, event))
            {
                return Ok(Reply::new(
                    200,
                    json!({"matched":false,"step":i+1,"proposal":proposal,"actual":reply,"results":results}),
                ));
            }
            let checks = state.evaluate(&s.assertions);
            let matched = s.status.is_none_or(|v| v == reply.status)
                && s.body.as_ref().is_none_or(|v| v == &reply.body)
                && checks.iter().all(|r| r["passed"] == true);
            results.push(
                json!({"step":i+1,"matched":matched,"actual":reply,"assertions":checks,"elapsed_ms":state.elapsed_ms}),
            );
            if !matched {
                break;
            }
        }
        let matched = results.iter().all(|r| r["matched"] == true);
        Ok(Reply::new(
            200,
            json!({"matched":matched,"step":results.len(),"results":results}),
        ))
    })
    .await
}

// A single rejected write is evidence for a candidate guard, never an automatic policy.
fn suggest(state: &sim::WorldState, event: &sim::Event) -> Option<serde_json::Value> {
    let sim::Event::RecordChanged {
        action,
        collection,
        before: Some(row),
        actor,
        ..
    } = event
    else {
        return None;
    };
    let rule = state.product.as_ref()?.data.actions.get(action)?;
    if actor != "agent" || rule.collection != *collection {
        return None;
    }
    let field = ["status", "state"].into_iter().find(|name| row.contains_key(*name))?;
    let value = row.get(field)?;
    Some(
        json!({"action":action,"guard":{"left":{"field":field},"op":"ne","right":value,"code":format!("trace_conflict_{}",rule.guards.len())}}),
    )
}
