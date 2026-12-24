use laravel::model::model;
use laravel::time::Timestamp;
use serde_json::Value;

#[model]
pub struct WorldExchange {
    pub id: u64,
    pub generation_id: u64,
    pub step: i32,
    pub actor: String,
    pub command: Value,
    pub reply: Value,
    pub events: Value,
    pub before_ms: i64,
    pub after_ms: i64,
    pub digest: String,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
