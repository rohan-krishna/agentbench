use laravel::model::model;
use laravel::time::Timestamp;
use serde_json::Value;

#[model]
pub struct WorldGeneration {
    pub id: u64,
    pub world_id: u64,
    pub number: i32,
    pub origin: String,
    pub snapshot_id: Option<String>,
    pub template: String,
    pub kernel_version: i32,
    pub schema_version: i32,
    pub initial_state: Value,
    pub state: Value,
    pub step: i32,
    pub digest: String,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
