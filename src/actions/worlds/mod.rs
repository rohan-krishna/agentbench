pub mod access;
use agentbench_simulation::{KernelError, Reply};
use laravel::Error;

#[derive(Debug, thiserror::Error)]
#[error("World operation failed ({0:?})")]
pub struct Problem(pub Reply);

pub fn problem(status: u16, code: &str, message: &str) -> Error {
    Problem(Reply::error(status, code, message)).into()
}
pub fn missing() -> Error {
    Problem(Reply::missing()).into()
}
pub fn invalid(field: &str) -> Error {
    let hint = match field {
        "body" => "Send a single JSON object with the required fields and no unknown fields.",
        "template" => "Choose banking.v1 or supply a product definition for product.v1.",
        "account_count" => "Choose between 2 and 100 accounts.",
        "seed" => "Use an integer seed between 0 and 2147483647.",
        "approval_threshold_paise" => "Enter an approval threshold of 1 to 100000001 paise.",
        "start_at" => "Use UTC with seconds, for example 2026-01-01T09:00:00Z.",
        "after_ms" => "Set after_ms to a whole number between 1 and 2592000000.",
        "by_ms" => "Advance by 1 to 86400000 milliseconds.",
        "account_id" => "Select an account that exists in this world.",
        "request_key" => "Use 1–96 letters, digits, periods, underscores or hyphens for the request key.",
        "private_fixtures" => "Recorded calls stay private. Remove fixtures before saving a shareable design.",
        "twin" => "Check package version, routes, fields, assertions and public actions.",
        "product" => "Include 1–16 collections and 0–48 actions.",
        "collection" => "Choose an existing collection with at least one record.",
        "collections" => "Check record IDs and use the same field names and types for every row in a collection.",
        "actions" => "Include a public action. Each action needs a description and must create or update a record.",
        "action" => "Choose an action defined by the target product.",
        "inputs" => "Supply a valid record ID and exactly the declared inputs with their expected types.",
        "follow_up" => "Use a positive delay and a valid update action on the same collection with matching inputs.",
        "guards" => "Check the condition fields, input types, comparisons and conflict codes.",
        "changes" => "Check target fields, linked records, operations and value types.",
        "events" => "Check event types, account references, amounts and required fields for this template.",
        "definition" => "Reduce the saved definition to 60000 bytes or fewer.",
        "name" => "Enter a name of 1–100 characters.",
        _ => &format!("Check {field}."),
    };
    let mut reply = Reply::error(422, "invalid_fields", hint);
    reply.body["error"]["field"] = field.into();
    Problem(reply).into()
}
fn capacity() -> Error {
    problem(409, "capacity_reached", "This world has reached its capacity.")
}
fn incompatible() -> Error {
    problem(409, "incompatible_version", "This simulation version is not supported.")
}
fn corrupt() -> Error {
    problem(409, "integrity_error", "The stored state failed verification.")
}
pub fn kernel(error: KernelError) -> Error {
    match error {
        KernelError::Invalid("route") => missing(),
        KernelError::Invalid(field) => invalid(field),
        KernelError::Capacity => capacity(),
        KernelError::Incompatible => incompatible(),
        KernelError::Corrupt => corrupt(),
    }
}

mod contract;
pub use contract::agent_contract;
mod history;
mod lifecycle;
use crate::models::{World, WorldExchange, WorldGeneration};
use access::Principal;
use agentbench_simulation::{self as sim, Command, WorldConfig, WorldState};
pub use history::*;
use laravel::{
    Result,
    db::{self, col},
    model::{create, update},
};
pub use lifecycle::*;
use serde_json::{Value, json};

const MAX_SNAPSHOTS: u64 = 20;
const VERSION: i32 = sim::VERSION as i32;

pub async fn create(principal: &Principal, config: WorldConfig) -> Result<World> {
    let state = sim::seed(&config).map_err(kernel)?;
    db::transaction(async |_| {
        principal.recheck().await?;
        let world = create!(World {
            public_id: laravel::str::uuid().to_string(),
            owner_id: principal.owner,
            name: config.name.trim(),
            config: json!(config),
            active_generation: 1,
            summary: summary(&state, 0)?
        })
        .await?;
        start(world.id, 1, "create", None, &state).await?;
        Ok(world)
    })
    .await
}

async fn start(
    world_id: u64,
    number: i32,
    origin: &str,
    snapshot_id: Option<String>,
    state: &WorldState,
) -> Result<()> {
    let data = json!(state);
    create!(WorldGeneration {
        world_id,
        number,
        origin,
        snapshot_id,
        template: &state.template,
        kernel_version: VERSION,
        schema_version: VERSION,
        initial_state: &data,
        state: &data,
        step: 0,
        digest: state.digest().map_err(kernel)?
    })
    .await?;
    Ok(())
}

fn summary(state: &WorldState, step: i32) -> Result<Value> {
    Ok(
        json!({"step":step,"template":state.template,"virtual_time":state.now().map_err(kernel)?,
        "accounts":state.accounts.len(),"transfers":state.transfers.len(),"pending":state.pending.len(),
        "next_event_ms":state.pending.first().map(|p|p.due_ms),
        "limits":{"steps":sim::MAX_STEPS,"transfers":sim::MAX_TRANSFERS,"pending":sim::MAX_PENDING,"snapshots":MAX_SNAPSHOTS,"state_bytes":sim::MAX_STATE}}),
    )
}

pub fn describe(world: &World) -> Value {
    let mut value = world.summary.clone();
    value["id"] = json!(world.public_id);
    value["name"] = json!(world.name);
    value["generation"] = json!(world.active_generation);
    value["updated_at"] = json!(world.updated_at);
    value
}

pub async fn owned(owner: u64, id: &str) -> Result<World> {
    World::query()
        .filter(World::public_id.eq(id) & World::owner_id.eq(owner))
        .first()
        .await?
        .ok_or_else(missing)
}

async fn generation(world: &World, number: i32) -> Result<WorldGeneration> {
    let g = WorldGeneration::query()
        .filter(WorldGeneration::world_id.eq(world.id) & WorldGeneration::number.eq(number))
        .first()
        .await?
        .ok_or_else(missing)?;
    compatible(&g.template, g.kernel_version, g.schema_version)?;
    Ok(g)
}
fn compatible(template: &str, kernel: i32, schema: i32) -> Result<()> {
    if kernel != VERSION || schema != VERSION || !matches!(template, sim::BANK | sim::PRODUCT) {
        return Err(incompatible());
    }
    Ok(())
}
fn checked(data: &Value, digest: &str) -> Result<WorldState> {
    let state: WorldState = serde_json::from_value(data.clone()).map_err(|_| corrupt())?;
    state.check().map_err(kernel)?;
    if state.digest().map_err(kernel)? != digest {
        return Err(corrupt());
    }
    Ok(state)
}

// Every writer locks the same world first, then checks the credential and active generation again.
async fn lock(principal: &Principal, id: &str, expected: Option<i32>) -> Result<(World, WorldGeneration)> {
    let _: u64 = db::table("worlds")
        .filter(col("owner_id").eq(principal.owner) & col("public_id").eq(id))
        .lock_for_update()
        .value("id")
        .await?
        .ok_or_else(missing)?;
    principal.recheck().await?;
    let world = owned(principal.owner, id).await?;
    if expected.is_some_and(|n| n != world.active_generation) {
        return Err(problem(
            409,
            "stale_generation",
            "The active generation changed. Refresh before trying again.",
        ));
    }
    let g = generation(&world, world.active_generation).await?;
    if principal.generation_id.is_some_and(|id| g.id != id) {
        return Err(access::unauthorized());
    }
    Ok((world, g))
}

pub async fn agent(principal: &Principal, command: Command) -> Result<Reply> {
    let generation_id = principal.generation_id.ok_or_else(access::unauthorized)?;
    if command.actor() != "agent" {
        return Err(access::unauthorized());
    }
    let world_id: u64 = db::table("world_generations")
        .filter(col("id").eq(generation_id))
        .value("world_id")
        .await?
        .ok_or_else(access::unauthorized)?;
    let id: String = db::table("worlds")
        .filter(col("id").eq(world_id))
        .value("public_id")
        .await?
        .ok_or_else(access::unauthorized)?;
    transact(principal, &id, None, command).await
}

pub async fn transact(principal: &Principal, id: &str, expected: Option<i32>, command: Command) -> Result<Reply> {
    if (principal.generation_id.is_some()) != (command.actor() == "agent")
        || expected.is_none() != principal.generation_id.is_some()
    {
        return Err(access::unauthorized());
    }
    db::transaction(async |_| {
        let (mut world, mut g) = lock(principal, id, expected).await?;
        let mut state = checked(&g.state, &g.digest)?;
        let step = g.step.checked_add(1).ok_or_else(capacity)?;
        let x = sim::execute(&mut state, step as u32, command).map_err(kernel)?;
        update!(g {
            step,
            state: json!(state),
            digest: &x.digest
        })
        .await?;
        create!(WorldExchange {
            generation_id: g.id,
            step,
            actor: &x.actor,
            command: json!(x.command),
            reply: json!(x.reply),
            events: json!(x.events),
            before_ms: x.before_ms,
            after_ms: x.after_ms,
            digest: &x.digest
        })
        .await?;
        update!(world {
            summary: summary(&state, step)?
        })
        .await?;
        let mut reply = x.reply;
        if expected.is_some() {
            reply.body["events"] = json!(x.events);
            reply.body["step"] = json!(step);
            reply.body["generation"] = json!(g.number);
        }
        Ok(reply)
    })
    .await
}
