use laravel::foundation::ApplicationBuilder;
use laravel::{Application, inertia, model};

use crate::http::middleware::{HandleInertiaRequests, example_middleware};
use crate::models::User;
use crate::routes;

laravel::db::migrations!(fn migrations = "database/migrations");

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(migrations())
        .with_schema(laravel::db::schema!("database/schema"))
        .with_auth(|auth, _| {
            auth.session::<model::Users<User>>();
        })
        .with_routing(|routing, _| {
            routing
                .web(routes::web::routes)
                .api(routes::api::routes)
                .channels(routes::channels::routes)
                .health("/up");
        })
        .with_errors(|errors, _| {
            errors.respond(|response, _, request| {
                if !(request.path().starts_with("/api/v1/") || request.path().starts_with("/console/")) {
                    return response;
                }
                use crate::http::handlers::simulation;
                use agentbench_simulation::Reply;
                let status = response.status().as_u16();
                let reply = match status {
                    401 | 419 => Reply::error(status, "invalid_credentials", "Sign in again."),
                    403 => Reply::error(status, "wrong_scope", "Access denied."),
                    404 => Reply::missing(),
                    413 => Reply::error(413, "body_too_large", "Request exceeds 64 KiB."),
                    400 | 422 => Reply::error(422, "invalid_fields", "Check the request format."),
                    500.. => simulation::internal(),
                    _ => return response,
                };
                simulation::respond(reply)
            });
        })
        .with_middleware(|middleware, _| {
            middleware.web(|web| {
                web.append(inertia::middleware(HandleInertiaRequests))
                    .append(example_middleware);
            });
        })
}

pub fn create() -> Application {
    configure().create()
}
