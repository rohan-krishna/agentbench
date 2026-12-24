use super::simulation::*;
use crate::actions::worlds::{self as actions, invalid};
use agentbench_simulation::{Command, Reply, Scenario};
use laravel::prelude::*;
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PageInput {
    cursor: Option<u64>,
    limit: Option<u32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Current {
    generation: i32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Advance {
    generation: i32,
    by_ms: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Install {
    generation: i32,
    scenario: Scenario,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    generation: i32,
    name: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Restore {
    generation: i32,
    snapshot_id: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Range {
    after_step: Option<i32>,
    limit: Option<u32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    at_step: Option<i32>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

pub async fn store(request: Request) -> Response {
    run(async {
        let principal = operator(&request).await?;
        let world = actions::create(&principal, body(&request)?).await?;
        let mut summary = actions::describe(&world);
        set_base(&mut summary, &request);
        Ok(Reply::new(201, summary))
    })
    .await
}
pub async fn index(request: Request) -> Response {
    run(async {
        let p = operator(&request).await?;
        let input: PageInput = query(&request)?;
        Ok(ok(actions::list(
            p.owner,
            input.cursor.unwrap_or_default(),
            limit(input.limit)?,
        )
        .await?))
    })
    .await
}
pub async fn show(Params(id): Params<String>, request: Request) -> Response {
    run(async {
        let p = operator(&request).await?;
        let w = actions::owned(p.owner, &id).await?;
        let mut data = actions::describe(&w);
        data["config"] = w.config;
        set_base(&mut data, &request);
        Ok(ok(data))
    })
    .await
}

pub mod contracts {
    use super::*;
    pub async fn show(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let world = actions::owned(p.owner, &id).await?;
            let base = bank_url(&request);
            Ok(ok(actions::agent_contract(&world, base.trim_end_matches("/bank"))?))
        })
        .await
    }
}

pub mod credentials {
    use super::*;
    pub async fn store(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let Current { generation } = body(&request)?;
            let world = actions::owned(p.owner, &id).await?;
            let issued = actions::issue(&p, &id, generation).await?;
            let mut data = json!({
                "token": issued.token, "key_id": issued.key_id,
                "expires_at": issued.expires_at, "template": world.config["template"]
            });
            set_base(&mut data, &request);
            Ok(Reply::new(201, data))
        })
        .await
    }
    pub async fn index(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            Ok(ok(actions::credentials(&actions::owned(p.owner, &id).await?).await?))
        })
        .await
    }
    pub async fn destroy(Params((id, key)): Params<(String, String)>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            actions::revoke(&p, &id, &key).await?;
            Ok(Reply::new(204, json!(null)))
        })
        .await
    }
}
pub mod advances {
    use super::*;
    pub async fn store(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let Advance { generation, by_ms } = body(&request)?;
            actions::transact(&p, &id, Some(generation), Command::Advance { by_ms }).await
        })
        .await
    }
}
pub mod scenarios {
    use super::*;
    pub async fn store(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let Install { generation, scenario } = body(&request)?;
            actions::transact(&p, &id, Some(generation), Command::Install { scenario }).await
        })
        .await
    }
}
pub mod snapshots {
    use super::*;
    pub async fn store(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let Snapshot { generation, name } = body(&request)?;
            Ok(Reply::new(201, actions::snapshot(&p, &id, generation, &name).await?))
        })
        .await
    }
    pub async fn index(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let input: PageInput = query(&request)?;
            let w = actions::owned(p.owner, &id).await?;
            Ok(ok(actions::snapshots(
                &w,
                input.cursor.unwrap_or_default(),
                limit(input.limit)?,
            )
            .await?))
        })
        .await
    }
}
pub mod restores {
    use super::*;
    pub async fn store(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let Restore {
                generation,
                snapshot_id,
            } = body(&request)?;
            Ok(Reply::new(
                201,
                actions::describe(&actions::restart(&p, &id, generation, Some(snapshot_id)).await?),
            ))
        })
        .await
    }
}
pub mod resets {
    use super::*;
    pub async fn store(Params(id): Params<String>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let Current { generation } = body(&request)?;
            Ok(Reply::new(
                201,
                actions::describe(&actions::restart(&p, &id, generation, None).await?),
            ))
        })
        .await
    }
}
pub mod exchanges {
    use super::*;
    pub async fn index(Params((id, n)): Params<(String, i32)>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let Range {
                after_step,
                limit: count,
            } = query(&request)?;
            let after = after_step.unwrap_or(0);
            if after < 0 {
                return Err(invalid("after_step"));
            }
            Ok(ok(actions::exchanges(
                &actions::owned(p.owner, &id).await?,
                n,
                after,
                limit(count)?,
            )
            .await?))
        })
        .await
    }
}
pub mod states {
    use super::*;
    pub async fn show(Params((id, n)): Params<(String, i32)>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            let Step { at_step } = query(&request)?;
            Ok(ok(
                actions::state(&actions::owned(p.owner, &id).await?, n, at_step).await?
            ))
        })
        .await
    }
}
pub mod verifications {
    use super::*;
    pub async fn store(Params((id, n)): Params<(String, i32)>, request: Request) -> Response {
        run(async {
            let p = operator(&request).await?;
            body::<Empty>(&request)?;
            Ok(ok(actions::verify(&actions::owned(p.owner, &id).await?, n).await?))
        })
        .await
    }
}

fn set_base(data: &mut serde_json::Value, request: &Request) {
    let url = bank_url(request);
    if data["template"] == agentbench_simulation::PRODUCT {
        data["product_base_url"] = json!(url.replace("/bank", "/product"));
    } else {
        data["bank_base_url"] = json!(url);
    }
}

pub mod previews {
    use super::*;
    pub async fn store(request: Request) -> Response {
        run(async {
            operator(&request).await?;
            let state = agentbench_simulation::seed(&body(&request)?).map_err(actions::kernel)?;
            Ok(ok(state))
        })
        .await
    }
}
