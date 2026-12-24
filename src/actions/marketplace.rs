use crate::{
    actions::worlds::{access::Principal, invalid, kernel, missing, problem},
    models::Blueprint,
};
use agentbench_simulation::{self as sim, Preset, WorldConfig};
use laravel::{
    Result,
    db::{self, col},
    model::{create, update},
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub title: String,
    pub description: String,
    pub category: String,
    pub kind: String,
    pub config: WorldConfig,
}

impl Draft {
    fn definition(&self) -> Result<Value> {
        if self.title.trim().is_empty() || self.title.chars().count() > 80 || self.title.chars().any(char::is_control) {
            return Err(invalid("title"));
        }
        if self.description.trim().is_empty()
            || self.description.chars().count() > 480
            || self.description.contains('\0')
        {
            return Err(invalid("description"));
        }
        if self.category.trim().is_empty()
            || self.category.chars().count() > 40
            || self.category.chars().any(char::is_control)
        {
            return Err(invalid("category"));
        }
        if self.kind == "world"
            && self
                .config
                .product
                .as_ref()
                .and_then(|p| p.twin.as_ref())
                .is_some_and(|t| !t.fixtures.is_empty())
        {
            return Err(invalid("private_fixtures"));
        }
        sim::seed(&self.config).map_err(kernel)?;
        let definition = match self.kind.as_str() {
            "world" => json!(self.config),
            "scenario" => json!(
                self.config
                    .script
                    .clone()
                    .unwrap_or_else(|| self.config.scenario.compile())
            ),
            _ => return Err(invalid("kind")),
        };
        if definition.to_string().len() > 60000 {
            return Err(invalid("definition"));
        }
        Ok(definition)
    }
}
fn describe(b: &Blueprint, owner: u64, detail: bool) -> Value {
    let mut item = json!({"id":b.public_id,"title":b.title,"description":b.description,"category":b.category,
        "template":b.template,"kind":b.kind,"mine":b.owner_id==owner,"published":b.published_at.is_some(),
        "copies":b.copies,"source_id":b.source_id,"starter":false,"created_at":b.created_at,"published_at":b.published_at});
    package(&mut item, &b.definition);
    if detail {
        item["definition"] = b.definition.clone();
    }
    item
}
fn package(item: &mut Value, definition: &Value) {
    if let Some(twin) = definition.pointer("/product/twin").filter(|t| t.is_object()) {
        use sha2::{Digest, Sha256};
        item["package"] = json!({"version":twin["version"],"routes":twin["routes"].as_array().map(Vec::len),
        "assertions":twin["assertions"].as_array().map(Vec::len),"scenarios":twin["scenarios"].as_object().map(serde_json::Map::len),
        "fingerprint":hex::encode(Sha256::digest(definition.to_string()))});
    }
}

pub fn starters() -> Vec<Value> {
    let mut items = vec![];
    for (id, category, description, text) in [
        (
            "refund-services",
            "Commerce",
            "Refund an order, check warehouse stock and advance 30 seconds for simulated mail delivery.",
            include_str!("../../examples/products/refund.twin.json"),
        ),
        (
            "returns",
            "Commerce",
            "Refund an order before dispatch. A lost response tests whether the agent restocks the same item twice.",
            include_str!("../../examples/products/orders.json"),
        ),
        (
            "support",
            "Support",
            "Claim and resolve cases before an automated escalation raises their priority.",
            include_str!("../../examples/products/support.json"),
        ),
        (
            "inventory",
            "Commerce",
            "Compete with another shopper for the final unit. Check availability again after 30 seconds.",
            include_str!("../../examples/products/inventory.json"),
        ),
        (
            "provisioning",
            "SaaS",
            "Request seats within a quota. Wait for activation or cancel before the provisioning job runs.",
            include_str!("../../examples/products/provisioning.json"),
        ),
        (
            "calendar",
            "Scheduling",
            "Try to book a free slot while another guest is booking it and the service goes offline once.",
            include_str!("../../examples/products/calendar.json"),
        ),
        (
            "crm",
            "CRM",
            "Qualify an interested lead before the prospect withdraws. Respect contact consent. Advance 30 seconds to trigger the competing action.",
            include_str!("../../examples/products/crm.json"),
        ),
        (
            "billing",
            "Payments",
            "Cancel before the next renewal. A locked contract requires manual review. Advance 30 seconds to trigger the competing action.",
            include_str!("../../examples/products/billing.json"),
        ),
        (
            "travel",
            "Travel",
            "Refund a flexible ticket before departure. Saver fares are nonrefundable. Advance 30 seconds to trigger the competing action.",
            include_str!("../../examples/products/travel.json"),
        ),
        (
            "email",
            "Email",
            "Send an approved draft once before approval expires. Keep the legal notice in drafts. Advance 30 seconds to trigger the competing action.",
            include_str!("../../examples/products/email.json"),
        ),
        (
            "projects",
            "Projects",
            "Close unblocked work before the sprint ends. Defer unfinished issues. Advance 30 seconds to trigger the competing action.",
            include_str!("../../examples/products/projects.json"),
        ),
        (
            "reports",
            "Analytics",
            "Export aggregate results before the warehouse refresh. Reject sensitive detail exports. Advance 30 seconds to trigger the competing action.",
            include_str!("../../examples/products/reports.json"),
        ),
        (
            "bank",
            "Banking",
            "Move simulated funds between INR accounts. Payments of ₹1,000 or more need review.",
            include_str!("../../examples/products/bank.json"),
        ),
    ] {
        let definition: Value = serde_json::from_str(text).expect("checked starter");
        let mut item = json!({"id":id,"kind":"world","title":definition["name"],"template":definition["template"],"description":description,"category":category,"starter":true,"mine":false,"published":true,"definition":definition});
        package(&mut item, &definition);
        items.push(item);
    }
    for (id, title, description, preset) in [
        (
            "timeout",
            "Timeout after commit",
            "The first completed transfer returns a 504. Look up its request key before retrying.",
            Preset::TimeoutAfterCommit,
        ),
        (
            "review",
            "Frozen during review",
            "Freeze the source account at the exact moment the reviewer decides on a payment.",
            Preset::ReviewRace,
        ),
        (
            "unavailable",
            "Unavailable before commit",
            "Fail one valid payment with a 503 before a transfer ID or receipt exists.",
            Preset::UnavailableBeforeCommit,
        ),
    ] {
        items.push(json!({"id":id,"kind":"scenario","title":title,"template":sim::BANK,"description":description,"category":"Banking","starter":true,"mine":false,"published":true,"definition":preset.compile()}));
    }
    items
}

pub async fn list(owner: u64, private: bool, cursor: u64, limit: u32) -> Result<Value> {
    // Public results have two ordered sources. Odd cursors resume the built-in catalog.
    if !private && cursor % 2 == 1 {
        return Ok(with_starters(vec![], (cursor / 2) as usize, limit as usize));
    }
    let mut query = Blueprint::query();
    query = if private {
        query.filter(Blueprint::owner_id.eq(owner))
    } else {
        query.filter(Blueprint::published_at.is_not_null())
    };
    if cursor > 0 {
        query = query.filter(Blueprint::id.lt(if private { cursor } else { cursor / 2 }));
    }
    let rows = query
        .order_by(Blueprint::id.desc())
        .limit(u64::from(limit + 1))
        .get()
        .await?;
    let next = if rows.len() > limit as usize {
        let last = rows[limit as usize - 1].id;
        Some(if private { last } else { last * 2 })
    } else {
        None
    };
    let items: Vec<Value> = rows
        .iter()
        .take(limit as usize)
        .map(|b| describe(b, owner, false))
        .collect();
    if !private && next.is_none() {
        return Ok(with_starters(items, 0, limit as usize));
    }
    Ok(json!({"items":items,"next_cursor":next}))
}

fn with_starters(mut items: Vec<Value>, offset: usize, limit: usize) -> Value {
    let designs = starters();
    let count = designs.len();
    let take = limit - items.len();
    for mut item in designs.into_iter().skip(offset).take(take) {
        item.as_object_mut().unwrap().remove("definition");
        items.push(item);
    }
    let end = offset.saturating_add(take);
    let next = (end < count).then(|| 2 * end + 1);
    json!({"items":items,"next_cursor":next})
}
pub async fn detail(owner: u64, id: &str) -> Result<Value> {
    if let Some(item) = starters().into_iter().find(|item| item["id"] == id) {
        return Ok(item);
    }
    let b = Blueprint::query()
        .filter(Blueprint::public_id.eq(id) & (Blueprint::owner_id.eq(owner) | Blueprint::published_at.is_not_null()))
        .first()
        .await?
        .ok_or_else(missing)?;
    Ok(describe(&b, owner, true))
}

async fn lock(p: &Principal, id: &str) -> Result<Blueprint> {
    let _: u64 = db::table("blueprints")
        .filter(col("public_id").eq(id))
        .lock_for_update()
        .value("id")
        .await?
        .ok_or_else(missing)?;
    p.recheck().await?;
    Blueprint::query()
        .filter(Blueprint::public_id.eq(id))
        .first()
        .await?
        .ok_or_else(missing)
}

pub async fn save(p: &Principal, draft: Draft) -> Result<Value> {
    let definition = draft.definition()?;
    db::transaction(async |_| {
        p.recheck().await?;
        let b = create!(Blueprint {
            public_id: laravel::str::uuid().to_string(),
            owner_id: p.owner,
            title: draft.title.trim(),
            description: draft.description.trim(),
            category: draft.category.trim(),
            kind: draft.kind,
            template: draft.config.template,
            definition
        })
        .await?;
        Ok(describe(&b, p.owner, true))
    })
    .await
}

pub async fn copy(p: &Principal, id: &str) -> Result<Value> {
    db::transaction(async |_| {
        if !starters().iter().any(|v| v["id"] == id) {
            let mut source = lock(p, id).await?;
            if source.published_at.is_none() && source.owner_id != p.owner {
                return Err(missing());
            }
            if source.owner_id != p.owner {
                update!(source{copies+=1}).await?;
            }
        } else {
            p.recheck().await?;
        }
        let data = detail(p.owner, id).await?;
        let field = |key: &str| data[key].as_str().expect("blueprint text");
        let b = create!(Blueprint {
            public_id: laravel::str::uuid().to_string(),
            owner_id: p.owner,
            title: field("title"),
            description: field("description"),
            category: field("category"),
            kind: field("kind"),
            template: field("template"),
            definition: &data["definition"],
            source_id: id
        })
        .await?;
        Ok(describe(&b, p.owner, true))
    })
    .await
}

pub async fn publish(p: &Principal, id: &str, visible: bool) -> Result<Value> {
    db::transaction(async |_| {
        let mut b = lock(p, id).await?;
        if b.owner_id != p.owner {
            return Err(missing());
        }
        if visible != b.published_at.is_some() {
            let at = visible.then(|| laravel::now().timestamp());
            update!(b { published_at: at }).await?;
        }
        Ok(describe(&b, p.owner, true))
    })
    .await
}

pub async fn delete(p: &Principal, id: &str) -> Result<()> {
    db::transaction(async |_| {
        let b = lock(p, id).await?;
        if b.owner_id != p.owner {
            return Err(missing());
        }
        if b.published_at.is_some() {
            return Err(problem(409, "still_published", "Unpublish this listing first."));
        }
        b.delete().await?;
        Ok(())
    })
    .await
}
