use super::*;
use serde_json::Map;
use sim::{FieldType, Product};

pub fn agent_contract(world: &World, base: &str) -> Result<Value> {
    let config: WorldConfig = serde_json::from_value(world.config.clone())?;
    let mut doc: Value = serde_json::from_str(include_str!("../../../public/openapi.json"))?;
    let paths = doc["paths"].take();
    let mut public = json!({});
    let mut allowed = vec!["Error"];
    if let Some(product) = config.product {
        allowed.extend([
            "ProductSchema",
            "ActionReceipt",
            "Invocation",
            "Fields",
            "Identifier",
            "Scalar",
        ]);
        public = product_endpoints(&paths, &product)?;
    } else {
        allowed.extend(["Account", "Payment", "Transfer", "CreatedTransfer"]);
        for (path, method, name) in [
            ("/bank/accounts", "get", "list_accounts"),
            ("/bank/accounts/{account_id}", "get", "get_account"),
            ("/bank/transfers", "post", "create_transfer"),
            ("/bank/transfers", "get", "find_transfer"),
            ("/bank/transfers/{transfer_id}", "get", "get_transfer"),
        ] {
            let mut op = paths[path][method].clone();
            op["operationId"] = json!(name);
            public[path][method] = op;
        }
    }
    doc["paths"] = public;
    doc["servers"] = json!([{"url": base}]);
    doc["info"] = json!({
        "title": format!("AgentBench · {}", config.template),
        "version": "1.0.0",
        "description": "Synthetic data only. Use the same Idempotency-Key for retries of one logical operation."
    });
    let components = &mut doc["components"];
    components["securitySchemes"]
        .as_object_mut()
        .ok_or_else(corrupt)?
        .remove("Operator");
    components["schemas"]
        .as_object_mut()
        .ok_or_else(corrupt)?
        .retain(|name, _| allowed.contains(&name.as_str()));
    Ok(doc)
}

fn fields<'a>(types: impl Iterator<Item = (&'a String, FieldType)>) -> Value {
    let properties = types
        .map(|(key, ty)| {
            let field = match ty {
                FieldType::Integer => {
                    json!({"type":"integer", "minimum": -9007199254740991_i64, "maximum":9007199254740991_i64})
                }
                FieldType::String => json!({"type":"string","maxLength":512}),
                FieldType::Boolean => json!({"type":"boolean"}),
            };
            (key.clone(), field)
        })
        .collect::<Map<_, _>>();
    let keys = properties.keys().collect::<Vec<_>>();
    json!({"type":"object","properties":properties,"additionalProperties":false,"required":keys})
}

fn product_endpoints(paths: &Value, product: &Product) -> Result<Value> {
    let mut public = json!({});
    for (path, name) in [("/product", "describe_product"), ("/product/receipts", "find_receipt")] {
        public[path] = paths[path].clone();
        public[path]["get"]["operationId"] = json!(name);
    }
    let mut records = Map::new();
    for (name, rows) in &product.collections {
        let sample = rows.values().next().ok_or_else(corrupt)?;
        let schema = fields(sample.iter().map(|(key, value)| (key, value.kind())));
        let record = json!({
            "type":"object", "additionalProperties":false, "required":["id","fields"],
            "properties":{"id":{"$ref":"#/components/schemas/Identifier"},"fields":schema,"as_of":{"type":"string","format":"date-time"}}
        });
        for (suffix, verb) in [("", "list"), ("/{id}", "get")] {
            let mut op = paths[format!("/product/records/{{collection}}{suffix}")]["get"].clone();
            op["operationId"] = json!(format!("{verb}_{name}"));
            op["summary"] = json!(format!("{verb} {name}"));
            op["parameters"]
                .as_array_mut()
                .ok_or_else(corrupt)?
                .retain(|p| p["name"] != "collection");
            let output = &mut op["responses"]["200"]["content"]["application/json"]["schema"];
            if suffix.is_empty() {
                output["properties"]["records"]["items"] = record.clone();
            } else {
                *output = record.clone();
            }
            public[format!("/product/records/{name}{suffix}")]["get"] = op;
        }
        records.insert(name.clone(), schema);
    }
    for (name, rule) in &product.actions {
        if rule.actor_only {
            continue;
        }
        let mut op = paths["/product/actions/{action}"]["post"].clone();
        op["parameters"]
            .as_array_mut()
            .ok_or_else(corrupt)?
            .retain(|p| p["name"] != "action");
        op["summary"] = json!(rule.description);
        op["operationId"] = json!(format!("run_{name}"));
        let required = if rule.inputs.is_empty() {
            vec!["record_id"]
        } else {
            vec!["record_id", "inputs"]
        };
        op["requestBody"]["content"]["application/json"]["schema"] = json!({
            "type":"object","additionalProperties":false,"required":required,
            "properties":{
                "record_id":{"$ref":"#/components/schemas/Identifier","description":format!("{} ID in {}", if rule.create {"New"} else {"Existing"}, rule.collection)},
                "inputs":fields(rule.inputs.iter().map(|(key, value)| (key, *value)))
            }
        });
        op["responses"]["200"]["content"]["application/json"]["schema"] = json!({
            "type":"object", "additionalProperties":false, "required":["record_id","record","at","replayed"],
            "properties":{"record_id":{"$ref":"#/components/schemas/Identifier"},"record":records[&rule.collection],
            "at":{"type":"string","format":"date-time"},"replayed":{"type":"boolean"}}
        });
        public[format!("/product/actions/{name}")]["post"] = op;
    }
    Ok(public)
}
