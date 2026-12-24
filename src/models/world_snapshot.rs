use laravel::model::model;
use laravel::time::Timestamp;
use serde_json::Value;

#[model]
pub struct WorldSnapshot {
    pub id: u64,
    pub public_id: String,
    pub world_id: u64,
    pub generation_id: u64,
    pub generation: i32,
    pub step: i32,
    pub name: String,
    pub state: Value,
    pub digest: String,
    pub template: String,
    pub kernel_version: i32,
    pub schema_version: i32,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
