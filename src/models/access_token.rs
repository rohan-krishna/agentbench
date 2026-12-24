use laravel::model::model;
use laravel::time::Timestamp;

#[model]
pub struct AccessToken {
    pub id: u64,
    pub key_id: String,
    #[serde(skip)]
    pub digest: String,
    pub scope: String,
    pub owner_id: u64,
    pub generation_id: Option<u64>,
    pub expires_at: Timestamp,
    pub revoked_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
