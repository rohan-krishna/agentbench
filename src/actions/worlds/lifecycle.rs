use super::*;
use crate::models::{AccessToken, WorldSnapshot};

pub async fn issue(principal: &Principal, id: &str, number: i32) -> Result<access::Issued> {
    db::transaction(async |_| {
        let (_, g) = lock(principal, id, Some(number)).await?;
        access::issue(principal.owner, Some(g.id)).await
    })
    .await
}
pub async fn revoke(principal: &Principal, id: &str, key_id: &str) -> Result<()> {
    db::transaction(async |_| {
        let (_, g) = lock(principal, id, None).await?;
        let mut credential = AccessToken::query()
            .filter(AccessToken::generation_id.eq(g.id) & AccessToken::key_id.eq(key_id))
            .first()
            .await?
            .ok_or_else(missing)?;
        update!(credential {
            revoked_at: laravel::now()
        })
        .await?;
        Ok(())
    })
    .await
}
pub async fn credentials(world: &World) -> Result<Value> {
    let g = generation(world, world.active_generation).await?;
    let items = AccessToken::query()
        .filter(
            AccessToken::generation_id.eq(g.id)
                & AccessToken::revoked_at.is_null()
                & AccessToken::expires_at.gt(laravel::now()),
        )
        .order_by(AccessToken::id.desc())
        .get()
        .await?;
    Ok(
        json!({"generation":g.number,"credentials":items.iter().map(|t|json!({"key_id":t.key_id,"expires_at":t.expires_at})).collect::<Vec<_>>()}),
    )
}
pub async fn snapshot(principal: &Principal, id: &str, number: i32, name: &str) -> Result<Value> {
    if name.trim().is_empty() || name.chars().count() > 100 || name.chars().any(char::is_control) {
        return Err(invalid("name"));
    }
    db::transaction(async |_| {
        let (w, g) = lock(principal, id, Some(number)).await?;
        if WorldSnapshot::query()
            .filter(WorldSnapshot::world_id.eq(w.id))
            .count()
            .await?
            >= MAX_SNAPSHOTS
        {
            return Err(capacity());
        }
        checked(&g.state, &g.digest)?;
        let snap = create!(WorldSnapshot {
            public_id: laravel::str::uuid().to_string(),
            world_id: w.id,
            generation_id: g.id,
            generation: number,
            step: g.step,
            name: name.trim(),
            state: &g.state,
            digest: &g.digest,
            template: &g.template,
            kernel_version: VERSION,
            schema_version: VERSION
        })
        .await?;
        Ok(metadata(&snap))
    })
    .await
}
fn metadata(s: &WorldSnapshot) -> Value {
    json!({"id":s.public_id,"name":s.name,"generation":s.generation,"step":s.step,"digest":s.digest,"created_at":s.created_at})
}
pub async fn snapshots(world: &World, cursor: u64, limit: u32) -> Result<Value> {
    #[derive(db::FromRow, serde::Serialize)]
    struct SnapshotInfo {
        #[serde(skip)]
        id: u64,
        #[serde(rename = "id")]
        public_id: String,
        name: String,
        generation: i32,
        step: i32,
        digest: String,
        created_at: laravel::time::Timestamp,
    }
    let mut rows: Vec<SnapshotInfo> = db::table("world_snapshots")
        .select(["id", "public_id", "name", "generation", "step", "digest", "created_at"])
        .filter(col("world_id").eq(world.id) & col("id").gt(cursor))
        .order_by("id")
        .limit((limit + 1) as u64)
        .get()
        .await?;
    let next = if rows.len() > limit as usize {
        rows.pop();
        rows.last().map(|s| s.id)
    } else {
        None
    };
    Ok(json!({"snapshots":rows,"next_cursor":next}))
}
pub async fn restart(principal: &Principal, id: &str, number: i32, snapshot: Option<String>) -> Result<World> {
    db::transaction(async |_| {
        let (mut world, g) = lock(principal, id, Some(number)).await?;
        let (state, origin) = if let Some(source) = &snapshot {
            let s = WorldSnapshot::query()
                .filter(WorldSnapshot::world_id.eq(world.id) & WorldSnapshot::public_id.eq(source))
                .first()
                .await?
                .ok_or_else(missing)?;
            compatible(&s.template, s.kernel_version, s.schema_version)?;
            (checked(&s.state, &s.digest)?, "restore")
        } else {
            let first = generation(&world, 1).await?;
            let state: WorldState = serde_json::from_value(first.initial_state)?;
            state.check().map_err(kernel)?;
            (state, "reset")
        };
        let next = number.checked_add(1).ok_or_else(capacity)?;
        start(world.id, next, origin, snapshot, &state).await?;
        let active =
            AccessToken::query().filter(AccessToken::generation_id.eq(g.id) & AccessToken::revoked_at.is_null());
        update!(active {
            revoked_at: laravel::now()
        })
        .await?;
        update!(world {
            active_generation: next,
            summary: summary(&state, 0)?
        })
        .await?;
        Ok(world)
    })
    .await
}
