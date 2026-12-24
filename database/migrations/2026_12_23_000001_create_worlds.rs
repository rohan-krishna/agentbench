use laravel::db::Transaction;
pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("worlds", |table| {
            table.id();
            table.string("public_id").unique();
            table.foreign_id("owner_id").references("users").cascade_on_delete();
            table.string("name");
            table.jsonb("config");
            table.integer("active_generation");
            table.jsonb("summary");
            table.timestamps();
            table.index(["owner_id", "id"]);
        })
        .await?;
    tx.schema()
        .create("world_generations", |table| {
            table.id();
            table.foreign_id("world_id").constrained().cascade_on_delete();
            table.integer("number");
            table.string("origin");
            table.string("snapshot_id").nullable();
            table.string("template");
            table.integer("kernel_version");
            table.integer("schema_version");
            table.jsonb("initial_state");
            table.jsonb("state");
            table.integer("step");
            table.string("digest");
            table.timestamps();
            table.unique(["world_id", "number"]);
        })
        .await?;
    tx.schema()
        .create("world_exchanges", |table| {
            table.id();
            table
                .foreign_id("generation_id")
                .references("world_generations")
                .cascade_on_delete();
            table.integer("step");
            table.string("actor");
            table.jsonb("command");
            table.jsonb("reply");
            table.jsonb("events");
            table.big_integer("before_ms");
            table.big_integer("after_ms");
            table.string("digest");
            table.timestamps();
            table.unique(["generation_id", "step"]);
        })
        .await?;
    tx.schema()
        .create("world_snapshots", |table| {
            table.id();
            table.string("public_id").unique();
            table.foreign_id("world_id").constrained().cascade_on_delete();
            table
                .foreign_id("generation_id")
                .references("world_generations")
                .cascade_on_delete();
            table.integer("generation");
            table.integer("step");
            table.string("name");
            table.jsonb("state");
            table.string("digest");
            table.string("template");
            table.integer("kernel_version");
            table.integer("schema_version");
            table.timestamps();
            table.index(["generation_id", "step"]);
            table.index(["world_id", "id"]);
        })
        .await?;
    tx.schema()
        .create("access_tokens", |table| {
            table.id();
            table.string("key_id").unique();
            table.string("digest");
            table.string("scope");
            table.foreign_id("owner_id").references("users").cascade_on_delete();
            table
                .foreign_id("generation_id")
                .nullable()
                .references("world_generations")
                .cascade_on_delete();
            table.timestamp("expires_at");
            table.timestamp("revoked_at").nullable();
            table.timestamps();
            table.index(["owner_id", "scope"]);
            table.index(["generation_id", "revoked_at"]);
        })
        .await
}
