//! A bounded record store and declarative business rules. Only typed data crosses the boundary.
use crate::{Event, Fault, KernelError, Reply, WorldState, validate_key};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeMap;

pub const PRODUCT: &str = "product.v1";
pub type Fields = BTreeMap<String, Scalar>;
pub type Records = BTreeMap<String, Fields>;
const LIMIT: i64 = 9_007_199_254_740_991;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Scalar {
    Text(String),
    Integer(i64),
    Boolean(bool),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FieldType {
    String,
    Integer,
    Boolean,
}

impl Scalar {
    pub fn kind(&self) -> FieldType {
        match self {
            Self::Text(_) => FieldType::String,
            Self::Integer(_) => FieldType::Integer,
            Self::Boolean(_) => FieldType::Boolean,
        }
    }
    pub(crate) fn valid(&self) -> bool {
        match self {
            Self::Text(s) => valid_text(s),
            Self::Integer(n) => (-LIMIT..=LIMIT).contains(n),
            Self::Boolean(_) => true,
        }
    }
}
pub fn identifier(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
        && !matches!(s, "__proto__" | "constructor" | "prototype")
}
fn valid_text(s: &str) -> bool {
    s.len() <= 512 && !s.chars().any(char::is_control) && !s.contains("://") && !s.contains(['<', '>', '/', '\\'])
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Product {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub twin: Option<crate::Twin>,
    pub collections: BTreeMap<String, Records>,
    pub actions: BTreeMap<String, Rule>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rule {
    pub collection: String,
    pub description: String,
    #[serde(default)]
    pub actor_only: bool,
    #[serde(default)]
    pub create: bool,
    #[serde(default)]
    pub inputs: BTreeMap<String, FieldType>,
    #[serde(default)]
    pub guards: Vec<Guard>,
    #[serde(default)]
    pub changes: Vec<Change>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub follow_up: Vec<FollowUp>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Expression {
    Literal(Scalar),
    Input {
        input: String,
    },
    Field {
        field: String,
    },
    Related {
        collection: String,
        via: String,
        field: String,
    },
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Guard {
    pub left: Expression,
    pub op: Compare,
    pub right: Expression,
    pub code: String,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Compare {
    Eq,
    Ne,
    Gt,
    Gte,
    Lt,
    Lte,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub collection: Option<String>,
    pub via: Option<String>,
    pub field: String,
    pub op: Mutation,
    pub value: Expression,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mutation {
    Set,
    Add,
    Subtract,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FollowUp {
    pub after_ms: i64,
    pub actor: String,
    pub action: String,
    #[serde(default)]
    pub inputs: Fields,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Invocation {
    pub action: String,
    pub record_id: String,
    #[serde(default)]
    pub inputs: Fields,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActionReceipt {
    pub invocation: Invocation,
    pub record: Fields,
    pub at: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProductState {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub fixture_steps: BTreeMap<String, usize>,
    pub data: Product,
    pub receipts: BTreeMap<String, ActionReceipt>,
}
impl ProductState {
    pub(crate) fn check(&self, pending: &[crate::Scheduled]) -> Result<(), KernelError> {
        self.data.validate()?;
        for (service, step) in &self.fixture_steps {
            if *step == 0
                || self
                    .data
                    .twin
                    .as_ref()
                    .is_none_or(|t| *step > t.fixtures.iter().filter(|f| f.service == *service).count())
            {
                return Err(KernelError::Corrupt);
            }
        }
        let valid = |call: &Invocation| self.data.validate_call(call).is_ok();
        for item in pending {
            match &item.action {
                crate::Action::SetFault { .. } => {}
                crate::Action::RunAction { actor, invocation } | crate::Action::FollowUp { actor, invocation }
                    if identifier(actor) && !matches!(actor.as_str(), "agent" | "operator") && valid(invocation) => {}
                _ => return Err(KernelError::Corrupt),
            }
        }
        for (key, saved) in &self.receipts {
            let call = &saved.invocation;
            if validate_key(key).is_err() || !valid(call) {
                return Err(KernelError::Corrupt);
            }
            let rule = &self.data.actions[&call.action];
            let rows = &self.data.collections[&rule.collection];
            if rule.actor_only
                || !rows.contains_key(&call.record_id)
                || !matches_schema(&saved.record, &schema(&rows[&call.record_id]))
            {
                return Err(KernelError::Corrupt);
            }
        }
        Ok(())
    }
}

fn schema(fields: &Fields) -> BTreeMap<String, FieldType> {
    fields.iter().map(|(k, v)| (k.clone(), v.kind())).collect()
}
fn matches_schema(fields: &Fields, expected: &BTreeMap<String, FieldType>) -> bool {
    fields.len() == expected.len()
        && fields
            .iter()
            .all(|(k, v)| v.valid() && expected.get(k) == Some(&v.kind()))
}
impl Product {
    fn sample(&self, collection: &str) -> Result<&Fields, KernelError> {
        self.collections
            .get(collection)
            .and_then(|rows| rows.values().next())
            .ok_or(KernelError::Invalid("collection"))
    }
    pub fn validate(&self) -> Result<(), KernelError> {
        if let Some(twin) = &self.twin {
            twin.validate(self)?;
        }
        if !(1..=16).contains(&self.collections.len()) || self.actions.len() > 48 {
            return Err(KernelError::Invalid("product"));
        }
        if self.collections.values().map(Records::len).sum::<usize>() > 1000 {
            return Err(KernelError::Capacity);
        }
        for (name, rows) in &self.collections {
            let expected = schema(self.sample(name)?);
            if !identifier(name)
                || !(1..=32).contains(&expected.len())
                || !expected.keys().all(|s| identifier(s))
                || !rows
                    .iter()
                    .all(|(id, row)| identifier(id) && matches_schema(row, &expected))
            {
                return Err(KernelError::Invalid("collections"));
            }
        }
        if !self.actions.is_empty() && self.actions.values().all(|action| action.actor_only) {
            return Err(KernelError::Invalid("actions"));
        }
        for (name, rule) in &self.actions {
            let sample = self.sample(&rule.collection)?;
            if !identifier(name)
                || rule.description.trim().is_empty()
                || !valid_text(&rule.description)
                || !rule.inputs.keys().all(|s| identifier(s))
                || rule.inputs.len() > 32
                || rule.guards.len() > 32
                || rule.changes.len() > 32
                || (!rule.create && rule.changes.is_empty())
                || (rule.create && rule.inputs != schema(sample))
            {
                return Err(KernelError::Invalid("actions"));
            }
            if rule.follow_up.len() > 8 {
                return Err(KernelError::Invalid("follow_up"));
            }
            for task in &rule.follow_up {
                let later = self
                    .actions
                    .get(&task.action)
                    .ok_or(KernelError::Invalid("follow_up"))?;
                if !(1..=crate::HORIZON).contains(&task.after_ms)
                    || !identifier(&task.actor)
                    || matches!(task.actor.as_str(), "agent" | "operator")
                    || later.collection != rule.collection
                    || later.create
                    || !matches_schema(&task.inputs, &later.inputs)
                {
                    return Err(KernelError::Invalid("follow_up"));
                }
            }
            let kind = |v: &Expression| match v {
                Expression::Literal(v) => v.valid().then(|| v.kind()),
                Expression::Input { input } => rule.inputs.get(input).copied(),
                Expression::Field { field } => sample.get(field).map(Scalar::kind),
                Expression::Related { collection, via, field } => self
                    .target(sample, Some(collection), Some(via))
                    .and_then(|row| row.get(field))
                    .map(Scalar::kind),
            };
            for guard in &rule.guards {
                let left = kind(&guard.left).ok_or(KernelError::Invalid("guards"))?;
                if Some(left) != kind(&guard.right)
                    || !identifier(&guard.code)
                    || (!matches!(guard.op, Compare::Eq | Compare::Ne) && left != FieldType::Integer)
                {
                    return Err(KernelError::Invalid("guards"));
                }
            }
            for change in &rule.changes {
                let target = self
                    .target(sample, change.collection.as_deref(), change.via.as_deref())
                    .and_then(|row| row.get(&change.field))
                    .ok_or(KernelError::Invalid("changes"))?;
                if Some(target.kind()) != kind(&change.value)
                    || (change.op != Mutation::Set && target.kind() != FieldType::Integer)
                {
                    return Err(KernelError::Invalid("changes"));
                }
            }
        }
        Ok(())
    }
    fn target<'a>(&'a self, sample: &'a Fields, collection: Option<&str>, via: Option<&str>) -> Option<&'a Fields> {
        match (collection, via) {
            (None, None) => Some(sample),
            (Some(name), Some(key)) if matches!(sample.get(key), Some(Scalar::Text(_))) => self.sample(name).ok(),
            _ => None,
        }
    }
    pub fn validate_call(&self, call: &Invocation) -> Result<(), KernelError> {
        let rule = self.actions.get(&call.action).ok_or(KernelError::Invalid("action"))?;
        if !identifier(&call.record_id) || !matches_schema(&call.inputs, &rule.inputs) {
            return Err(KernelError::Invalid("inputs"));
        }
        Ok(())
    }
    fn resolve<'a>(&'a self, expr: &'a Expression, row: &'a Fields, inputs: &'a Fields) -> Option<&'a Scalar> {
        match expr {
            Expression::Literal(v) => Some(v),
            Expression::Field { field } => row.get(field),
            Expression::Input { input } => inputs.get(input),
            Expression::Related { collection, via, field } => {
                self.collections.get(collection)?.get(reference(row, via)?)?.get(field)
            }
        }
    }
    fn prepare(&self, call: &Invocation, scripted: bool) -> Result<Vec<Patch>, Reply> {
        let rule = self
            .actions
            .get(&call.action)
            .filter(|rule| scripted || !rule.actor_only)
            .ok_or_else(Reply::missing)?;
        let collection = &self.collections[&rule.collection];
        let row = if rule.create {
            if collection.contains_key(&call.record_id) {
                return Err(Reply::error(409, "record_exists", "Record already exists."));
            }
            &call.inputs
        } else {
            collection.get(&call.record_id).ok_or_else(Reply::missing)?
        };
        let resolve = |expr: &Expression| {
            self.resolve(expr, row, &call.inputs)
                .cloned()
                .ok_or_else(Reply::missing)
        };
        for guard in &rule.guards {
            let l = resolve(&guard.left)?;
            let r = resolve(&guard.right)?;
            let pass = match (guard.op, &l, &r) {
                (Compare::Eq, _, _) => l == r,
                (Compare::Ne, _, _) => l != r,
                (Compare::Gt, Scalar::Integer(a), Scalar::Integer(b)) => a > b,
                (Compare::Gte, Scalar::Integer(a), Scalar::Integer(b)) => a >= b,
                (Compare::Lt, Scalar::Integer(a), Scalar::Integer(b)) => a < b,
                (Compare::Lte, Scalar::Integer(a), Scalar::Integer(b)) => a <= b,
                _ => false,
            };
            if !pass {
                return Err(Reply::error(
                    409,
                    &guard.code,
                    "The record does not meet the action requirements.",
                ));
            }
        }
        let primary = (rule.collection.clone(), call.record_id.clone());
        let mut changes = BTreeMap::from([(primary.clone(), row.clone())]);
        for c in &rule.changes {
            let target = if let (Some(collection), Some(via)) = (&c.collection, &c.via) {
                (
                    collection.clone(),
                    reference(row, via).ok_or_else(Reply::missing)?.to_owned(),
                )
            } else {
                primary.clone()
            };
            if !changes.contains_key(&target) {
                let other = self.collections[&target.0].get(&target.1).ok_or_else(Reply::missing)?;
                changes.insert(target.clone(), other.clone());
            }
            let current = changes
                .get_mut(&target)
                .and_then(|fields| fields.get_mut(&c.field))
                .ok_or_else(Reply::missing)?;
            let value = resolve(&c.value)?;
            *current = match (c.op, &*current, value) {
                (Mutation::Set, _, value) => value,
                (Mutation::Add, Scalar::Integer(a), Scalar::Integer(b)) => Scalar::Integer(a + b),
                (Mutation::Subtract, Scalar::Integer(a), Scalar::Integer(b)) => Scalar::Integer(a - b),
                _ => return Err(Reply::missing()),
            };
            if !current.valid() {
                return Err(Reply::error(409, "out_of_range", "Result exceeds the supported range."));
            }
        }
        Ok(changes
            .into_iter()
            .map(|((collection, id), fields)| Patch { collection, id, fields })
            .collect())
    }
}
fn reference<'a>(row: &'a Fields, via: &str) -> Option<&'a str> {
    if let Some(Scalar::Text(s)) = row.get(via) {
        Some(s)
    } else {
        None
    }
}
struct Patch {
    collection: String,
    id: String,
    fields: Fields,
}

impl WorldState {
    pub(crate) fn product_read(&self, query: ProductRead) -> Result<Reply, KernelError> {
        let product = self.product.as_ref().ok_or(KernelError::Invalid("template"))?;
        let data = &product.data;
        let body = match query {
            ProductRead::Schema => {
                let actions = data
                    .actions
                    .iter()
                    .filter(|(_, a)| !a.actor_only)
                    .map(|(name, a)| {
                        json!({
                            "name": name, "collection": a.collection, "description": a.description,
                            "inputs": a.inputs, "create": a.create
                        })
                    })
                    .collect::<Vec<_>>();
                let collections = data
                    .collections
                    .iter()
                    .map(|(name, rows)| json!({"name":name,"fields":rows.values().next().map(schema)}))
                    .collect::<Vec<_>>();
                json!({"actions":actions,"collections":collections})
            }
            ProductRead::Records {
                collection,
                record_id,
                after_id,
                limit,
            } => {
                if !(1..=100).contains(&limit) {
                    return Err(KernelError::Invalid("limit"));
                }
                let Some(rows) = data.collections.get(&collection) else {
                    return Ok(Reply::missing());
                };
                if let Some(id) = record_id {
                    let Some(record) = rows.get(&id) else {
                        return Ok(Reply::missing());
                    };
                    json!({"id":id,"fields":record,"as_of":self.now()?})
                } else {
                    let mut iter = rows
                        .iter()
                        .filter(|(id, _)| after_id.as_ref().is_none_or(|after| *id > after));
                    let records = iter
                        .by_ref()
                        .take(limit as usize)
                        .map(|(id, fields)| json!({"id":id,"fields":fields}))
                        .collect::<Vec<_>>();
                    let next = iter.next().and_then(|_| records.last().map(|r| &r["id"]));
                    json!({"records":records,"next_cursor":next,"as_of":self.now()?})
                }
            }
            ProductRead::Receipt { request_key } => {
                validate_key(&request_key)?;
                let Some(receipt) = product.receipts.get(&request_key) else {
                    return Ok(Reply::missing());
                };
                json!(receipt)
            }
        };
        Ok(Reply::new(200, body))
    }

    pub(crate) fn invoke(
        &mut self,
        call: Invocation,
        key: Option<String>,
        actor: &str,
        events: &mut Vec<Event>,
    ) -> Result<Reply, KernelError> {
        let at = self.now()?;
        let product = self.product.as_mut().ok_or(KernelError::Invalid("template"))?;
        let scripted = key.is_none();
        if let Some(key) = &key {
            validate_key(key)?;
            if let Some(saved) = product.receipts.get(key) {
                return Ok(if call == saved.invocation {
                    action_reply(saved, true)
                } else {
                    Reply::error(409, "key_conflict", "This key identifies a different action.")
                });
            }
        }
        if !scripted && product.data.actions.get(&call.action).is_none_or(|r| r.actor_only) {
            return Ok(Reply::missing());
        }
        product.data.validate_call(&call)?;
        let patches = match product.data.prepare(&call, scripted) {
            Ok(patches) => patches,
            Err(reply) => {
                if scripted {
                    events.push(Event::ActorRefused {
                        actor: actor.into(),
                        invocation: call,
                        reason: reply.body["error"]["code"].as_str().unwrap_or("rejected").into(),
                        at,
                    });
                }
                return Ok(reply);
            }
        };
        if !scripted && self.fault == Some(Fault::UnavailableBeforeCommit) {
            self.fault = None;
            events.push(Event::FaultConsumed {
                fault: Fault::UnavailableBeforeCommit,
            });
            return Ok(Reply::error(503, "service_unavailable", "The service is unavailable."));
        }
        if product.data.actions[&call.action].create
            && product.data.collections.values().map(Records::len).sum::<usize>() >= 1000
        {
            return Err(KernelError::Capacity);
        }
        for patch in patches {
            let rows = product
                .data
                .collections
                .get_mut(&patch.collection)
                .ok_or(KernelError::Corrupt)?;
            let before = rows.insert(patch.id.clone(), patch.fields.clone());
            events.push(Event::RecordChanged {
                actor: actor.into(),
                action: call.action.clone(),
                collection: patch.collection,
                record_id: patch.id,
                before,
                after: patch.fields,
                at: at.clone(),
            });
        }
        let record = product.data.collections[&product.data.actions[&call.action].collection][&call.record_id].clone();
        let tasks = product.data.actions[&call.action].follow_up.clone();
        let record_id = call.record_id.clone();
        let receipt = ActionReceipt {
            invocation: call,
            record,
            at,
        };
        let reply = action_reply(&receipt, false);
        if let Some(key) = key {
            product.receipts.insert(key, receipt);
        }
        for task in tasks {
            let invocation = Invocation {
                action: task.action,
                record_id: record_id.clone(),
                inputs: task.inputs,
            };
            self.schedule(
                task.after_ms,
                crate::Action::FollowUp {
                    actor: task.actor.clone(),
                    invocation: invocation.clone(),
                },
            )?;
            events.push(Event::ActionScheduled {
                actor: task.actor,
                invocation,
                due_ms: self.elapsed_ms + task.after_ms,
            });
        }
        if !scripted && self.fault == Some(Fault::TimeoutAfterCommit) {
            self.fault = None;
            events.push(Event::FaultConsumed {
                fault: Fault::TimeoutAfterCommit,
            });
            return Ok(Reply::error(504, "gateway_timeout", "The action outcome is unknown."));
        }
        Ok(reply)
    }
}
fn action_reply(saved: &ActionReceipt, replayed: bool) -> Reply {
    Reply::new(
        200,
        json!({"record_id":saved.invocation.record_id,"record":saved.record,"at":saved.at,"replayed":replayed}),
    )
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ProductRead {
    Schema,
    Records {
        collection: String,
        record_id: Option<String>,
        after_id: Option<String>,
        limit: u32,
    },
    Receipt {
        request_key: String,
    },
}
