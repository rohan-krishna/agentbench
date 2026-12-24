use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Twin {
    pub version: String,
    pub routes: Vec<Binding>,
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "deserialize_fixtures"
    )]
    pub fixtures: Vec<HttpFixture>,
    #[serde(default)]
    pub scenarios: BTreeMap<String, Scenario>,
    #[serde(default)]
    pub assertions: Vec<Assertion>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HttpFixture {
    pub service: String,
    pub method: String,
    pub path: String,
    #[serde(default)]
    pub query: BTreeMap<String, String>,
    pub body: Value,
    #[serde(default)]
    pub ignore: Vec<String>,
    pub reply: Reply,
}
// JSONB rewrites object key order. Keep state digests stable across a database round trip.
fn deserialize_fixtures<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<HttpFixture>, D::Error> {
    let mut fixtures = Vec::<HttpFixture>::deserialize(d)?;
    for fixture in &mut fixtures {
        fixture.body.sort_all_objects();
        normalize_numbers(&mut fixture.body);
        fixture.reply.body.sort_all_objects();
    }
    Ok(fixtures)
}
// JS encoders emit 0 for 0.0. Only coerce exactly representable, safe integers.
fn normalize_numbers(value: &mut Value) {
    match value {
        Value::Object(map) => map.values_mut().for_each(normalize_numbers),
        Value::Array(items) => items.iter_mut().for_each(normalize_numbers),
        Value::Number(n) if n.is_f64() => {
            if let Some(f) = n.as_f64()
                && f.fract() == 0.0
                && f.abs() < 9_007_199_254_740_992.0
            {
                *value = Value::from(f as i64);
            }
        }
        _ => {}
    }
}

impl HttpFixture {
    fn check(&self, c: &HttpCall) -> bool {
        if c.method != self.method || c.path != self.path || c.query != self.query {
            return false;
        }
        let mut body = c.body.clone();
        for pointer in &self.ignore {
            let Some(actual) = body.pointer_mut(pointer) else {
                return false;
            };
            let Some(expected) = self.body.pointer(pointer) else {
                return false;
            };
            *actual = expected.clone();
        }
        normalize_numbers(&mut body);
        self.body == body
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Assertion {
    pub collection: String,
    pub id: String,
    pub field: String,
    pub equals: Scalar,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Binding {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub integer_id: bool,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub parents: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub wire_types: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pagination: Option<Pagination>,
    pub service: String,
    pub method: String,
    pub path: String,
    pub collection: String,
    pub action: Option<String>,
    pub status: u16,
    #[serde(default)]
    pub list: bool,
    pub envelope: Option<String>,
    #[serde(default)]
    pub output: BTreeMap<String, String>,
    #[serde(default)]
    pub input: BTreeMap<String, String>,
    #[serde(default)]
    pub required: Vec<String>,
    #[serde(default)]
    pub defaults: Fields,
    #[serde(default)]
    pub constraints: BTreeMap<String, Constraint>,
    #[serde(default)]
    pub errors: BTreeMap<String, Reply>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pagination {
    pub total: String,
    pub next_cursor: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Constraint {
    pub minimum: Option<i64>,
    pub maximum: Option<i64>,
    #[serde(default)]
    pub choices: Vec<Scalar>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HttpCall {
    pub service: String,
    pub method: String,
    pub path: String,
    #[serde(default)]
    pub query: BTreeMap<String, String>,
    #[serde(default)]
    pub body: Value,
    pub key: Option<String>,
}
fn param(s: &str) -> bool {
    s.strip_prefix('{')
        .and_then(|v| v.strip_suffix('}'))
        .is_some_and(identifier)
}
fn valid_segment(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && !matches!(s, "." | "..")
        && s.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}
const INVALID: KernelError = KernelError::Invalid("twin");
impl Twin {
    pub fn validate(&self, p: &Product) -> Result<(), KernelError> {
        let mut seen = BTreeSet::new();
        if self.version.split('.').count() != 3
            || !self.version.split('.').all(|v| v.parse::<u32>().is_ok())
            || (self.routes.is_empty() && self.fixtures.is_empty())
            || self.routes.len() > 96
            || self.fixtures.len() > 64
            || self.fixtures.iter().any(|f| {
                !identifier(&f.service)
                    || self.routes.iter().any(|b| b.service == f.service)
                    || !matches!(f.method.as_str(), "GET" | "POST" | "PATCH" | "PUT" | "DELETE")
                    || !f
                        .path
                        .strip_prefix('/')
                        .is_some_and(|path| path.split('/').all(valid_segment))
                    || !(200..=599).contains(&f.reply.status)
                    || f.ignore.iter().any(|p| p.is_empty() || f.body.pointer(p).is_none())
            })
            || self.assertions.len() > 64
            || self.scenarios.len() > 16
        {
            return Err(INVALID);
        }
        for a in &self.assertions {
            if !identifier(&a.id)
                || !a.equals.valid()
                || p.collections
                    .get(&a.collection)
                    .and_then(|r| r.values().next())
                    .and_then(|r| r.get(&a.field))
                    .is_none_or(|v| v.kind() != a.equals.kind())
            {
                return Err(INVALID);
            }
        }
        for b in &self.routes {
            let row = p
                .collections
                .get(&b.collection)
                .and_then(|r| r.values().next())
                .ok_or(INVALID)?;
            let parts = b.path.strip_prefix('/').ok_or(INVALID)?.split('/').collect::<Vec<_>>();
            let names = parts
                .iter()
                .filter(|s| param(s))
                .map(|s| &s[1..s.len() - 1])
                .collect::<Vec<_>>();
            let n = names.iter().filter(|s| !b.parents.contains_key(**s)).count();
            if names.iter().collect::<BTreeSet<_>>().len() != names.len()
                || b.parents
                    .iter()
                    .any(|(k, f)| !names.contains(&k.as_str()) || !matches!(row.get(f), Some(Scalar::Text(_))))
                || b.wire_types.iter().any(|(f, k)| {
                    !matches!(row.get(f), Some(Scalar::Text(_)))
                        || !matches!(
                            k.trim_end_matches('?'),
                            "array" | "number" | "integer" | "boolean" | "string" | "object"
                        )
                })
                || b.pagination.as_ref().is_some_and(|p| {
                    !b.list
                        || b.envelope.is_none()
                        || !identifier(&p.total)
                        || !identifier(&p.next_cursor)
                        || p.total == p.next_cursor
                        || [&p.total, &p.next_cursor].contains(&b.envelope.as_ref().unwrap())
                })
            {
                return Err(INVALID);
            }
            let canonical = parts
                .iter()
                .map(|s| if param(s) { "{}" } else { *s })
                .collect::<Vec<_>>();
            if !identifier(&b.service)
                || b.path.len() > 512
                || n > 1
                || parts.iter().any(|s| !param(s) && !valid_segment(s))
                || !seen.insert((&b.service, &b.method, canonical))
                || !(200..=299).contains(&b.status)
                || b.envelope.as_deref().is_some_and(|k| !identifier(k))
                || b.errors.values().any(|r| !(400..=599).contains(&r.status))
                || b.output
                    .iter()
                    .any(|(k, v)| !wire_name(k) || (v != "id" && !row.contains_key(v)))
                || b.input.keys().any(|k| !wire_name(k))
                || b.required.iter().any(|k| !b.input.contains_key(k))
            {
                return Err(INVALID);
            }
            match (&*b.method, &b.action) {
                ("GET", None) if b.list == (n == 0) => {}
                ("POST" | "PUT" | "PATCH" | "DELETE", Some(a)) if !b.list => {
                    let r = p.actions.get(a).ok_or(INVALID)?;
                    if r.actor_only
                        || r.collection != b.collection
                        || r.create != (n == 0)
                        || b.input.values().any(|k| k != "id" && !r.inputs.contains_key(k))
                        || b.defaults
                            .iter()
                            .any(|(k, v)| !v.valid() || r.inputs.get(k) != Some(&v.kind()))
                    {
                        return Err(INVALID);
                    }
                }
                _ => return Err(INVALID),
            }
        }
        Ok(())
    }
}
fn wire_name(k: &str) -> bool {
    k.split('.').count() <= 6 && k.split('.').all(identifier)
}
fn flatten(b: &Binding, v: &Value, prefix: &str, out: &mut Fields) -> Result<(), KernelError> {
    for (k, v) in v.as_object().ok_or(KernelError::Invalid("inputs"))? {
        if !identifier(k) {
            return Err(KernelError::Invalid("inputs"));
        }
        let name = format!("{prefix}{k}");
        if !wire_name(&name) {
            return Err(KernelError::Invalid("inputs"));
        }
        if let Some(kind) = b.input.get(&name).and_then(|k| b.wire_types.get(k)) {
            let valid = match kind.trim_end_matches('?') {
                "array" => v.is_array(),
                "number" => v.is_number(),
                "integer" => v.is_i64(),
                "object" => v.is_object(),
                "boolean" => v.is_boolean(),
                _ => v.is_string(),
            };
            let value = Scalar::Text(v.to_string());
            if !(valid || v.is_null() && kind.ends_with('?')) || !value.valid() {
                return Err(KernelError::Invalid("inputs"));
            }
            out.insert(name, value);
        } else if v.is_object() {
            flatten(b, v, &format!("{name}."), out)?
        } else {
            let field: Scalar = serde_json::from_value(v.clone()).map_err(|_| KernelError::Invalid("inputs"))?;
            if !field.valid() {
                return Err(KernelError::Invalid("inputs"));
            }
            out.insert(name, field);
        }
    }
    Ok(())
}
impl Binding {
    fn matches(&self, c: &HttpCall) -> bool {
        self.service == c.service
            && self.method == c.method
            && self.path.split('/').count() == c.path.split('/').count()
            && self
                .path
                .split('/')
                .zip(c.path.split('/'))
                .all(|(a, b)| a == b || param(a) && identifier(b))
    }
    fn render(&self, id: &str, row: &Value) -> Value {
        let wire_id = if self.integer_id {
            json!(id.parse::<u64>().ok())
        } else {
            json!(id)
        };
        if self.output.is_empty() {
            let mut out = row.clone();
            out["id"] = wire_id;
            return out;
        }
        let mut out = json!({});
        for (key, src) in &self.output {
            let mut slot = &mut out;
            for k in key.split('.') {
                if !slot.is_object() {
                    *slot = json!({})
                }
                slot = &mut slot[k];
            }
            *slot = if src == "id" {
                wire_id.clone()
            } else if self.wire_types.contains_key(src) {
                row[src]
                    .as_str()
                    .and_then(|v| serde_json::from_str(v).ok())
                    .unwrap_or(Value::Null)
            } else {
                row[src].clone()
            };
        }
        out
    }
    fn wrap(&self, v: Value) -> Reply {
        if self.status == 204 {
            return Reply::new(204, Value::Null);
        }
        Reply::new(
            self.status,
            if let Some(k) = &self.envelope {
                json!({(k):v})
            } else {
                v
            },
        )
    }
    fn failure(&self, r: Reply) -> Reply {
        self.errors
            .get(r.body["error"]["code"].as_str().unwrap_or(""))
            .or_else(|| self.errors.get(&r.status.to_string()))
            .cloned()
            .unwrap_or(r)
    }
}
impl WorldState {
    /// Keep volatile values out of history, including rejected calls. A different
    /// JSON type guarantees that a redacted mismatch still fails on replay.
    pub(crate) fn sanitize_recorded_request(&self, call: &mut HttpCall) {
        let Some(product) = &self.product else { return };
        let Some(twin) = &product.data.twin else { return };
        if !twin.fixtures.iter().any(|f| f.service == call.service) {
            return;
        }
        let next = product.fixture_steps.get(&call.service).copied().unwrap_or_default();
        let fixture = twin.fixtures.iter().filter(|f| f.service == call.service).nth(next);
        call.key = None;
        if let Some(expected) = fixture
            && expected.check(call)
        {
            call.body = expected.body.clone();
        } else {
            call.query.clear();
            call.body = if fixture.is_some_and(|f| f.body.is_null()) {
                json!({})
            } else {
                Value::Null
            };
        }
    }

    pub(crate) fn http(&mut self, c: HttpCall, events: &mut Vec<Event>) -> Result<Reply, KernelError> {
        let product = self.product.as_mut().ok_or(INVALID)?;
        if let Some(twin) = &product.data.twin
            && twin.fixtures.iter().any(|f| f.service == c.service)
        {
            let next = product.fixture_steps.get(&c.service).copied().unwrap_or_default();
            let Some(expected) = twin.fixtures.iter().filter(|f| f.service == c.service).nth(next) else {
                return Ok(Reply::error(409, "fixture_exhausted", "No more recorded responses."));
            };
            if !expected.check(&c) {
                return Ok(Reply::error(
                    409,
                    "fixture_mismatch",
                    "Request differs from the next recorded call.",
                ));
            }
            product.fixture_steps.insert(c.service, next + 1);
            return Ok(expected.reply.clone());
        }
        let data = &product.data;
        let b = data
            .twin
            .as_ref()
            .and_then(|t| {
                t.routes
                    .iter()
                    .filter(|b| b.matches(&c))
                    .min_by_key(|b| b.path.contains('{'))
            })
            .cloned()
            .ok_or(KernelError::Invalid("route"))?;
        let rows = &data.collections[&b.collection];
        let mut id = None;
        let mut parents = Fields::new();
        for (part, value) in b.path.split('/').zip(c.path.split('/')).filter(|(k, _)| param(k)) {
            if let Some(field) = b.parents.get(&part[1..part.len() - 1]) {
                parents.insert(field.clone(), Scalar::Text(value.to_owned()));
            } else {
                id = Some(value)
            }
        }
        let belongs = |row: &Fields| parents.iter().all(|(k, v)| row.get(k) == Some(v));
        if id.is_some_and(|id| rows.get(id).is_some_and(|row| !belongs(row))) {
            return Ok(b.failure(Reply::missing()));
        }
        if c.key.as_ref().is_some_and(|k| validate_key(k).is_err()) {
            return Err(KernelError::Invalid("request_key"));
        }
        if b.list {
            let mut cursor = None;
            let mut offset = 0;
            let mut limit = 100;
            let mut page = 1;
            let mut filters = vec![];
            let first = rows.values().next().ok_or(INVALID)?;
            for (k, v) in &c.query {
                let err = KernelError::Invalid("query");
                let number = || v.parse::<usize>().ok().filter(|n| *n <= 1000).ok_or(err);
                match k.as_str() {
                    "limit" | "per_page" => {
                        limit = number()?;
                        if !(1..=100).contains(&limit) {
                            return Err(err);
                        }
                    }
                    "cursor" if b.pagination.is_some() && identifier(v) => cursor = Some(v),
                    "offset" => offset = number()?,
                    "page" => {
                        page = number()?;
                        if page == 0 {
                            return Err(err);
                        }
                    }
                    _ if first.contains_key(k) && v.len() <= 512 => filters.push((k, v)),
                    _ => return Err(err),
                }
            }
            let filtered = rows
                .iter()
                .filter(|(_, r)| {
                    belongs(r)
                        && filters.iter().all(|(k, v)| match &r[*k] {
                            Scalar::Text(s) => s == *v,
                            Scalar::Boolean(x) => {
                                if *x {
                                    v.as_str() == "true"
                                } else {
                                    v.as_str() == "false"
                                }
                            }
                            Scalar::Integer(x) => v.parse::<i64>().ok() == Some(*x),
                        })
                })
                .collect::<Vec<_>>();
            let mut iter = filtered
                .iter()
                .filter(|(id, _)| cursor.is_none_or(|v| *id > v))
                .skip(offset + (page - 1) * limit);
            let slice = iter.by_ref().take(limit).collect::<Vec<_>>();
            let list = slice.iter().map(|(id, r)| b.render(id, &json!(r))).collect::<Vec<_>>();
            let mut reply = b.wrap(json!(list));
            if let Some(meta) = &b.pagination {
                reply.body[&meta.total] = json!(filtered.len());
                reply.body[&meta.next_cursor] = json!(iter.next().and_then(|_| slice.last().map(|(id, _)| id)));
            }
            return Ok(reply);
        }
        if !c.query.is_empty() {
            return Err(KernelError::Invalid("query"));
        }
        let Some(action) = &b.action else {
            let id = id.ok_or(INVALID)?;
            return Ok(rows
                .get(id)
                .map_or_else(|| b.failure(Reply::missing()), |row| b.wrap(b.render(id, &json!(row)))));
        };
        let mut flat = Fields::new();
        if !c.body.is_null() {
            flatten(&b, &c.body, "", &mut flat)?
        }
        if flat.keys().any(|k| !b.input.contains_key(k)) {
            return Err(KernelError::Invalid("inputs"));
        }
        let bad = || b.failure(Reply::error(422, "validation_error", "Invalid input."));
        if b.required.iter().any(|k| !flat.contains_key(k)) {
            return Ok(bad());
        }
        let key = c.key.ok_or(KernelError::Invalid("request_key"))?;
        let rule = &data.actions[action];
        let mut inputs = b.defaults.clone();
        let mut record_id = id.map(str::to_owned);
        for (wire, v) in flat {
            if let Some(bounds) = b.constraints.get(&wire)
                && ((!bounds.choices.is_empty() && !bounds.choices.contains(&v))
                    || matches!(v,Scalar::Integer(n) if bounds.minimum.is_some_and(|m|n<m)||bounds.maximum.is_some_and(|m|n>m)))
            {
                return Ok(bad());
            }
            let k = &b.input[&wire];
            if k == "id" {
                let s = match v {
                    Scalar::Integer(n) if b.integer_id && n >= 0 => n.to_string(),
                    Scalar::Text(s) if !b.integer_id => s,
                    _ => return Ok(bad()),
                };
                if !identifier(&s) || record_id.as_ref().is_some_and(|id| id != &s) {
                    return Ok(bad());
                }
                record_id = Some(s)
            } else {
                inputs.insert(k.clone(), v);
            }
        }
        let record_id = record_id.unwrap_or_else(|| {
            let digest = Sha256::digest(key.as_bytes());
            if b.integer_id {
                let mut bytes = [0; 8];
                bytes[2..].copy_from_slice(&digest[..6]);
                u64::from_be_bytes(bytes).to_string()
            } else {
                format!("sim_{}", &hex::encode(digest)[..20])
            }
        });
        if !rule.create {
            let Some(row) = rows.get(&record_id) else {
                return Ok(b.failure(Reply::missing()));
            };
            for name in rule.inputs.keys() {
                if let Some(value) = product
                    .receipts
                    .get(&key)
                    .and_then(|r| r.invocation.inputs.get(name))
                    .or_else(|| row.get(name))
                {
                    inputs.entry(name.clone()).or_insert_with(|| value.clone());
                }
            }
        }
        for (field, value) in parents {
            if rule.create {
                inputs.insert(field, value);
            } else if inputs.get(&field).is_some_and(|v| v != &value) {
                return Ok(bad());
            }
        }
        let call = Invocation {
            action: action.clone(),
            record_id: record_id.clone(),
            inputs,
        };
        if data.validate_call(&call).is_err() {
            return Ok(bad());
        }
        let reply = self.invoke(call, Some(key), "agent", events)?;
        Ok(if reply.status == 200 {
            b.wrap(b.render(&record_id, &reply.body["record"]))
        } else {
            b.failure(reply)
        })
    }
}
impl WorldState {
    pub fn evaluate(&self, checks: &[Assertion]) -> Vec<Value> {
        checks
            .iter()
            .map(|a| {
                let actual = self
                    .product
                    .as_ref()
                    .and_then(|p| p.data.collections.get(&a.collection))
                    .and_then(|r| r.get(&a.id))
                    .and_then(|r| r.get(&a.field));
                json!({"expected":a,"actual":actual,"passed":actual==Some(&a.equals)})
            })
            .collect()
    }
}
