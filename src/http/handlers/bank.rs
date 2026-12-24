use super::simulation::*;
use crate::actions::worlds::{
    self,
    access::{AGENT, Principal},
    invalid,
};
use agentbench_simulation::{Command, validate_key};
use laravel::prelude::*;
use serde::Deserialize;

async fn handle(request: Request, parse: impl FnOnce(&Request) -> laravel::Result<Command>) -> Response {
    run(async {
        let principal = Principal::bearer(request.bearer_token(), AGENT).await?;
        worlds::agent(&principal, parse(&request)?).await
    })
    .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Accounts {
    after_id: Option<String>,
    limit: Option<u32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Lookup {
    request_key: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

pub mod accounts {
    use super::*;
    pub async fn index(request: Request) -> Response {
        handle(request, |r| {
            let input: Accounts = query(r)?;
            Ok(Command::ListAccounts {
                after_id: input.after_id,
                limit: limit(input.limit)?,
            })
        })
        .await
    }
    pub async fn show(Params(account_id): Params<String>, request: Request) -> Response {
        handle(request, |r| {
            query::<Empty>(r)?;
            Ok(Command::GetAccount { account_id })
        })
        .await
    }
}
pub mod transfers {
    use super::*;
    pub async fn store(request: Request) -> Response {
        handle(request, |r| {
            query::<Empty>(r)?;
            let key = r.header("idempotency-key").ok_or_else(|| invalid("request_key"))?;
            validate_key(key).map_err(|_| invalid("request_key"))?;
            Ok(Command::CreateTransfer {
                request_key: key.into(),
                payment: body(r)?,
            })
        })
        .await
    }
    pub async fn show(Params(transfer_id): Params<String>, request: Request) -> Response {
        handle(request, |r| {
            query::<Empty>(r)?;
            Ok(Command::GetTransfer { transfer_id })
        })
        .await
    }
    pub async fn index(request: Request) -> Response {
        handle(request, |r| {
            let Lookup { request_key } = query(r)?;
            Ok(Command::FindTransfer { request_key })
        })
        .await
    }
}
