use crate::{
    actions::{marketplace, worlds},
    models::User,
};
use laravel::{
    inertia::{self, Page, props},
    prelude::*,
};
use serde_json::json;

#[laravel::auth::page(home)]
pub async fn index(Authenticated(user): Authenticated<User>) -> laravel::Result<Page> {
    let rows = worlds::list(user.id, 0, 100).await?;
    Ok(inertia::render("Worlds/Index", props! {initial=>rows}))
}
pub async fn create() -> Page {
    inertia::render("Worlds/Create", props! {starters=>marketplace::starters()})
}
pub async fn show(Authenticated(user): Authenticated<User>, Params(id): Params<String>) -> laravel::Result<Page> {
    let world = worlds::owned(user.id, &id).await.map_err(hide_missing)?;
    let mut summary = worlds::describe(&world);
    summary["config"] = world.config;
    Ok(inertia::render("Worlds/Show", props! {world=>summary}))
}
fn hide_missing(e: laravel::Error) -> laravel::Error {
    if e.downcast_ref::<worlds::Problem>().is_some() {
        laravel::abort(404)
    } else {
        e
    }
}

pub mod catalog {
    use super::*;
    pub async fn index(Authenticated(user): Authenticated<User>) -> laravel::Result<Page> {
        browse(user.id, false, None).await
    }
    pub async fn show(Authenticated(user): Authenticated<User>, Params(id): Params<String>) -> laravel::Result<Page> {
        let selected = marketplace::detail(user.id, &id).await.map_err(hide_missing)?;
        browse(user.id, selected["published"] == false, Some(selected)).await
    }
    pub async fn library(Authenticated(user): Authenticated<User>) -> laravel::Result<Page> {
        browse(user.id, true, None).await
    }
    async fn browse(owner: u64, private: bool, selected: Option<serde_json::Value>) -> laravel::Result<Page> {
        let initial = marketplace::list(owner, private, 0, 100).await?;
        Ok(inertia::render(
            "Worlds/Catalog",
            props! {initial,library=>private,selected=>json!(selected)},
        ))
    }
}
