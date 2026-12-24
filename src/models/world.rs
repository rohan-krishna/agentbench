use laravel::model::model;
use laravel::time::Timestamp;
use serde_json::Value;

#[model]
pub struct World {
    pub id: u64,
    pub public_id: String,
    pub owner_id: u64,
    pub name: String,
    pub config: Value,
    pub active_generation: i32,
    pub summary: Value,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
