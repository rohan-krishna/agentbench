use laravel::{model::model, time::Timestamp};
use serde_json::Value;

#[model]
pub struct Blueprint {
    pub id: u64,
    pub public_id: String,
    pub owner_id: u64,
    pub title: String,
    pub description: String,
    pub kind: String,
    pub category: String,
    pub template: String,
    pub definition: Value,
    pub source_id: Option<String>,
    #[default]
    pub copies: i32,
    pub published_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
