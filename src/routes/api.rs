use crate::http::handlers::{bank, products, worlds};
use laravel::http::middleware::{LimitBody, LimitUploads};
use laravel::prelude::*;
use serde_json::json;

pub fn routes(route: &mut Router) {
    route.get("/version", async || Json(json!({ "laravel": laravel::VERSION })));
    route
        .prefix("/v1")
        .middleware(LimitBody::bytes(65536))
        .middleware(LimitUploads::bytes(65536))
        .group(|route| {
            controls(route);
            route.any("/twin/{service}/{*path}", crate::http::handlers::twins::dispatch);
            route.get("/product", products::show);
            route.get("/product/records/{collection}", products::records::index);
            route.get("/product/records/{collection}/{id}", products::records::show);
            route.get("/product/receipts", products::receipts::show);
            route.post("/product/actions/{action}", products::actions::store);
            route.get("/bank/accounts", bank::accounts::index);
            route.get("/bank/accounts/{id}", bank::accounts::show);
            route.post("/bank/transfers", bank::transfers::store);
            route.get("/bank/transfers", bank::transfers::index);
            route.get("/bank/transfers/{id}", bank::transfers::show);
        });
}
pub fn controls(route: &mut Router) {
    use crate::http::handlers::marketplace;
    route.post("/trace-checks", crate::http::handlers::twins::store);
    route.get("/marketplace", marketplace::index);
    route.get("/marketplace/{id}", marketplace::show);
    route.post("/marketplace/{id}/copies", marketplace::copies::store);
    route.get("/library", marketplace::library::index);
    route.post("/library", marketplace::library::store);
    route.delete("/library/{id}", marketplace::library::destroy);
    route.post("/library/{id}/publication", marketplace::publications::store);
    route.delete("/library/{id}/publication", marketplace::publications::destroy);
    route.get("/worlds", worlds::index);
    route.post("/worlds", worlds::store);
    route.post("/worlds/previews", worlds::previews::store);
    route.get("/worlds/{id}", worlds::show);
    route.get("/worlds/{id}/openapi", worlds::contracts::show);
    route.get("/worlds/{id}/credentials", worlds::credentials::index);
    route.post("/worlds/{id}/credentials", worlds::credentials::store);
    route.delete("/worlds/{id}/credentials/{key}", worlds::credentials::destroy);
    route.post("/worlds/{id}/advances", worlds::advances::store);
    route.post("/worlds/{id}/scenarios", worlds::scenarios::store);
    route.get("/worlds/{id}/snapshots", worlds::snapshots::index);
    route.post("/worlds/{id}/snapshots", worlds::snapshots::store);
    route.post("/worlds/{id}/restores", worlds::restores::store);
    route.post("/worlds/{id}/resets", worlds::resets::store);
    route.get("/worlds/{id}/generations/{n}/exchanges", worlds::exchanges::index);
    route.get("/worlds/{id}/generations/{n}/state", worlds::states::show);
    route.post(
        "/worlds/{id}/generations/{n}/verifications",
        worlds::verifications::store,
    );
}
