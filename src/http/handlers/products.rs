use super::simulation::*;
use crate::actions::worlds::{
    self,
    access::{AGENT, Principal},
    invalid,
};
use agentbench_simulation::{Command, Fields, Invocation, ProductRead};
use laravel::prelude::*;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    record_id: String,
    #[serde(default)]
    inputs: Fields,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    after_id: Option<String>,
    limit: Option<u32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Key {
    request_key: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

async fn read(request: Request, parse: impl FnOnce(&Request) -> laravel::Result<ProductRead>) -> Response {
    run(async {
        let principal = Principal::bearer(request.bearer_token(), AGENT).await?;
        worlds::agent(
            &principal,
            Command::ProductRead {
                query: parse(&request)?,
            },
        )
        .await
    })
    .await
}

pub async fn show(request: Request) -> Response {
    read(request, |r| {
        query::<Empty>(r)?;
        Ok(ProductRead::Schema)
    })
    .await
}
pub mod records {
    use super::*;
    pub async fn index(Params(collection): Params<String>, request: Request) -> Response {
        read(request, |r| {
            let page: Page = query(r)?;
            Ok(ProductRead::Records {
                collection,
                record_id: None,
                after_id: page.after_id,
                limit: limit(page.limit)?,
            })
        })
        .await
    }
    pub async fn show(Params((collection, id)): Params<(String, String)>, request: Request) -> Response {
        read(request, |r| {
            query::<Empty>(r)?;
            Ok(ProductRead::Records {
                collection,
                record_id: Some(id),
                after_id: None,
                limit: 1,
            })
        })
        .await
    }
}
pub mod receipts {
    use super::*;
    pub async fn show(request: Request) -> Response {
        read(request, |r| {
            let Key { request_key } = query(r)?;
            Ok(ProductRead::Receipt { request_key })
        })
        .await
    }
}
pub mod actions {
    use super::*;
    pub async fn store(Params(action): Params<String>, request: Request) -> Response {
        run(async {
            let principal = Principal::bearer(request.bearer_token(), AGENT).await?;
            query::<Empty>(&request)?;
            let request_key = request
                .header("idempotency-key")
                .ok_or_else(|| invalid("request_key"))?
                .to_string();
            let Input { record_id, inputs } = body(&request)?;
            worlds::agent(
                &principal,
                Command::Invoke {
                    request_key,
                    invocation: Invocation {
                        action,
                        record_id,
                        inputs,
                    },
                },
            )
            .await
        })
        .await
    }
}
