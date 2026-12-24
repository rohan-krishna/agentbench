use super::problem;
use crate::models::{AccessToken, User};
use laravel::db::{self, col};
use laravel::model::{create, update};
use laravel::prelude::*;
use laravel::time::Timestamp;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

pub const AGENT: &str = "agent";
pub const OPERATOR: &str = "operator";

pub struct Principal {
    pub owner: u64,
    pub generation_id: Option<u64>,
    token_id: Option<u64>,
}
impl Principal {
    pub fn session(user: &User) -> Self {
        Self {
            owner: user.id,
            generation_id: None,
            token_id: None,
        }
    }

    pub async fn bearer(raw: Option<&str>, scope: &str) -> laravel::Result<Self> {
        let raw = raw.ok_or_else(unauthorized)?;
        let (id, secret) = raw.split_once('.').ok_or_else(unauthorized)?;
        if id.len() != 36 || secret.len() != 48 {
            return Err(unauthorized());
        }
        let token = AccessToken::query()
            .filter(AccessToken::key_id.eq(id))
            .first()
            .await?
            .ok_or_else(unauthorized)?;
        if !bool::from(token.digest.as_bytes().ct_eq(digest(raw).as_bytes())) {
            return Err(unauthorized());
        }
        validate(&token)?;
        if scope != token.scope {
            return Err(problem(
                403,
                "wrong_scope",
                "This credential cannot access that resource.",
            ));
        }
        Ok(Self {
            owner: token.owner_id,
            generation_id: token.generation_id,
            token_id: Some(token.id),
        })
    }
    pub async fn recheck(&self) -> laravel::Result<()> {
        if let Some(id) = self.token_id {
            let _: Option<u64> = db::table("access_tokens")
                .filter(col("id").eq(id))
                .shared_lock()
                .value("id")
                .await?;
            let token = AccessToken::find(id).await?.ok_or_else(unauthorized)?;
            validate(&token)?;
            if token.owner_id != self.owner || token.generation_id != self.generation_id {
                return Err(unauthorized());
            }
        }
        Ok(())
    }
}

pub fn unauthorized() -> laravel::Error {
    problem(401, "invalid_credentials", "A valid credential is required.")
}
fn validate(token: &AccessToken) -> laravel::Result<()> {
    if token.revoked_at.is_some() || token.expires_at <= laravel::now().timestamp() {
        return Err(unauthorized());
    }
    Ok(())
}
fn digest(raw: &str) -> String {
    hex::encode(Sha256::digest(raw.as_bytes()))
}

pub struct Issued {
    pub token: String,
    pub key_id: String,
    pub expires_at: Timestamp,
}
pub(super) async fn issue(owner: u64, generation_id: Option<u64>) -> laravel::Result<Issued> {
    let (scope, hours) = if generation_id.is_some() {
        (AGENT, 24)
    } else {
        (OPERATOR, 720)
    };
    let key_id = laravel::str::uuid().to_string();
    let token = format!("{key_id}.{}", laravel::str::random(48));
    let expires_at = laravel::now().plus(hours.hours()).timestamp();
    create!(AccessToken {
        owner_id: owner,
        generation_id,
        key_id: &key_id,
        digest: digest(&token),
        scope,
        expires_at
    })
    .await?;
    Ok(Issued {
        token,
        key_id,
        expires_at,
    })
}
pub async fn rotate(user: &User) -> laravel::Result<Issued> {
    db::transaction(async |_| {
        let _: Option<u64> = db::table("users")
            .filter(col("id").eq(user.id))
            .lock_for_update()
            .value("id")
            .await?;
        let active = AccessToken::query().filter(
            AccessToken::owner_id.eq(user.id) & AccessToken::scope.eq(OPERATOR) & AccessToken::revoked_at.is_null(),
        );
        update!(active {
            revoked_at: laravel::now()
        })
        .await?;
        issue(user.id, None).await
    })
    .await
}
