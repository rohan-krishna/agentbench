use super::*;
use sim::{Exchange, Verification};

pub async fn list(owner: u64, cursor: u64, limit: u32) -> Result<Value> {
    let rows = World::query()
        .filter(World::owner_id.eq(owner) & World::id.gt(cursor))
        .order_by(World::id)
        .limit((limit + 1) as u64)
        .get()
        .await?;
    let next = if rows.len() > limit as usize {
        Some(rows[limit as usize - 1].id)
    } else {
        None
    };
    Ok(json!({"worlds":rows.iter().take(limit as usize).map(describe).collect::<Vec<_>>(),"next_cursor":next}))
}
fn exchange(row: WorldExchange) -> std::result::Result<Exchange, Verification> {
    let step = row.step as u32;
    Ok(Exchange {
        step,
        actor: row.actor,
        command: serde_json::from_value(row.command).map_err(|_| Verification::mismatch(step, "command"))?,
        reply: serde_json::from_value(row.reply).map_err(|_| Verification::mismatch(step, "reply"))?,
        events: serde_json::from_value(row.events).map_err(|_| Verification::mismatch(step, "events"))?,
        before_ms: row.before_ms,
        after_ms: row.after_ms,
        digest: row.digest,
    })
}
pub async fn exchanges(world: &World, number: i32, after: i32, limit: u32) -> Result<Value> {
    let g = generation(world, number).await?;
    let rows = WorldExchange::query()
        .filter(WorldExchange::generation_id.eq(g.id) & WorldExchange::step.gt(after) & WorldExchange::step.le(g.step))
        .order_by(WorldExchange::step)
        .limit(limit as u64)
        .get()
        .await?;
    let next = rows.last().filter(|row| row.step < g.step).map(|row| row.step);
    let data = rows
        .iter()
        .map(|row| {
            json!({"step":row.step,"actor":row.actor,"command":row.command,"reply":row.reply,"events":row.events,
        "before_ms":row.before_ms,"after_ms":row.after_ms,"digest":row.digest,"recorded_at":row.created_at})
        })
        .collect::<Vec<_>>();
    Ok(json!({"generation":number,"step":g.step,"exchanges":data,"next_cursor":next}))
}
async fn reconstruct(g: &WorldGeneration, through: i32) -> Result<std::result::Result<WorldState, Verification>> {
    let Ok(initial) = serde_json::from_value::<WorldState>(g.initial_state.clone()) else {
        return Ok(Err(Verification::mismatch(0, "initial_state")));
    };
    if initial.version != sim::VERSION || initial.template != g.template {
        return Err(incompatible());
    }
    let mut replay = match sim::Replay::start(initial) {
        Ok(replay) => replay,
        Err(report) => return Ok(Err(report)),
    };
    let mut after = 0;
    while after < through {
        let rows = WorldExchange::query()
            .filter(
                WorldExchange::generation_id.eq(g.id) & WorldExchange::step.gt(after) & WorldExchange::step.le(through),
            )
            .order_by(WorldExchange::step)
            .limit(32)
            .get()
            .await?;
        let Some(last) = rows.last() else {
            return Ok(Err(Verification::mismatch(after as u32 + 1, "step")));
        };
        after = last.step;
        let batch = tokio::task::spawn_blocking(move || {
            for row in rows {
                replay.push(&exchange(row)?)?;
            }
            Ok(replay)
        })
        .await?;
        replay = match batch {
            Ok(replay) => replay,
            Err(report) => return Ok(Err(report)),
        };
    }
    Ok(replay.finish())
}
pub async fn verify(world: &World, number: i32) -> Result<Verification> {
    let g = generation(world, number).await?;
    match reconstruct(&g, g.step).await? {
        Ok(state) if state.digest().map_err(kernel)? == g.digest && json!(state) == g.state => Ok(Verification {
            matched: true,
            through_step: g.step as u32,
            first_difference: None,
        }),
        Ok(_) => Ok(Verification::mismatch(g.step as u32, "state")),
        Err(report) => Ok(report),
    }
}

pub async fn state(world: &World, number: i32, at: Option<i32>) -> Result<Value> {
    let g = generation(world, number).await?;
    let step = at.unwrap_or(g.step);
    if !(0..=g.step).contains(&step) {
        return Err(invalid("at_step"));
    }
    let state = if at.is_some() {
        reconstruct(&g, step).await?.map_err(|_| corrupt())?
    } else {
        checked(&g.state, &g.digest)?
    };
    let mut data = json!(state);
    if let Some(twin) = state.product.as_ref().and_then(|p| p.data.twin.as_ref()) {
        data["checks"] = json!(state.evaluate(&twin.assertions));
    }
    data["generation"] = json!(number);
    data["active_generation"] = json!(world.active_generation);
    data["step"] = json!(step);
    data["virtual_time"] = json!(state.now().map_err(kernel)?);
    data["digest"] = json!(state.digest().map_err(kernel)?);
    data["origin"] = json!(g.origin);
    data["snapshot_id"] = json!(g.snapshot_id);
    Ok(data)
}
