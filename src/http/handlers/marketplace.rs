use super::simulation::*;
use crate::actions::marketplace;
use agentbench_simulation::Reply;
use laravel::prelude::*;
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Filters {
    cursor: Option<u64>,
    limit: Option<u32>,
}

async fn browse(request: Request, private: bool) -> Response {
    run(async {
        let p = operator(&request).await?;
        let f: Filters = query(&request)?;
        Ok(ok(marketplace::list(
            p.owner,
            private,
            f.cursor.unwrap_or_default(),
            limit(f.limit)?,
        )
        .await?))
    })
    .await
}
pub async fn index(request: Request) -> Response {
    browse(request, false).await
}
pub async fn show(Params(id): Params<String>, request: Request) -> Response {
    run(async { Ok(ok(marketplace::detail(operator(&request).await?.owner, &id).await?)) }).await
}
pub mod library {
    use super::*;
    pub async fn index(request: Request) -> Response {
        browse(request, true).await
    }
    pub async fn store(request: Request) -> Response {
        run(async {
            Ok(Reply::new(
                201,
                marketplace::save(&operator(&request).await?, body(&request)?).await?,
            ))
        })
        .await
    }
    pub async fn destroy(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            marketplace::delete(&operator(&request).await?, &id).await?;
            Ok(Reply::new(204, json!(null)))
        })
        .await
    }
}
pub mod publications {
    use super::*;
    pub async fn store(Params(id): Params<String>, request: Request) -> Response {
        run(async { Ok(ok(marketplace::publish(&operator(&request).await?, &id, true).await?)) }).await
    }
    pub async fn destroy(Params(id): Params<String>, request: Request) -> Response {
        run(async { Ok(ok(marketplace::publish(&operator(&request).await?, &id, false).await?)) }).await
    }
}
pub mod copies {
    use super::*;
    pub async fn store(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            Ok(Reply::new(
                201,
                marketplace::copy(&operator(&request).await?, &id).await?,
            ))
        })
        .await
    }
}
