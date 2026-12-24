use crate::http::handlers::{console, sessions, welcome};
use laravel::{
    auth::{Authenticate, RedirectIfAuthenticated},
    http::middleware::{LimitBody, LimitUploads},
    prelude::*,
};

pub fn routes(route: &mut Router) {
    route.get("/", welcome::show);
    route
        .get("/login", sessions::create)
        .middleware(RedirectIfAuthenticated);
    route
        .post("/login", sessions::store)
        .middleware(RedirectIfAuthenticated);
    route.middleware(Authenticate).group(|route| {
        route.post("/logout", sessions::destroy);
        route.get("/worlds", console::index);
        route.get("/worlds/create", console::create);
        route.get("/worlds/{id}", console::show);
        route.get("/marketplace", console::catalog::index);
        route.get("/marketplace/{id}", console::catalog::show);
        route.get("/library", console::catalog::library);
        route
            .prefix("/console")
            .middleware(LimitBody::bytes(65536))
            .middleware(LimitUploads::bytes(65536))
            .group(crate::routes::api::controls);
    });

    route.fallback(async || laravel::abort(404));
}
