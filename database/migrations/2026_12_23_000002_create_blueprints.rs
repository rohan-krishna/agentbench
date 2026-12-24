use laravel::db::Transaction;

pub async fn migrate(tx: &mut Transaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("blueprints", |table| {
            table.id();
            table.string("public_id").unique();
            table.foreign_id("owner_id").references("users").cascade_on_delete();
            table.string("title");
            table.text("description");
            table.string("kind");
            table.string("category");
            table.string("template");
            table.jsonb("definition");
            table.string("source_id").nullable();
            table.integer("copies").default(0);
            table.timestamp("published_at").nullable();
            table.timestamps();
            table.index(["owner_id", "id"]);
            table.index(["published_at", "id"]);
        })
        .await
}
