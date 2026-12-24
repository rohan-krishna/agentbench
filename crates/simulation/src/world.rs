use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const BANK: &str = "banking.v1";
pub const MAX_TRANSFERS: usize = 1000;
pub const MAX_STATE: usize = 8 * 1024 * 1024;
pub const MAX_STEPS: u32 = 10_000;
pub const VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KernelError {
    Invalid(&'static str),
    Capacity,
    Incompatible,
    Corrupt,
}
pub type ConfigError = KernelError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorldConfig {
    pub name: String,
    pub template: String,
    #[serde(default = "default_seed")]
    pub seed: u32,
    #[serde(default = "default_count")]
    pub account_count: u32,
    #[serde(default = "default_start")]
    pub start_at: String,
    #[serde(default = "default_threshold")]
    pub approval_threshold_paise: i64,
    #[serde(default)]
    pub scenario: Preset,
    #[serde(default)]
    pub script: Option<Scenario>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub product: Option<Product>,
}
fn default_seed() -> u32 {
    42
}
fn default_count() -> u32 {
    2
}
fn default_start() -> String {
    "2026-01-01T09:00:00Z".into()
}
fn default_threshold() -> i64 {
    100_000
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct WorldState {
    pub version: u32,
    pub template: String,
    pub seed: u32,
    pub start_at: String,
    pub elapsed_ms: i64,
    pub approval_threshold_paise: i64,
    pub customers: BTreeMap<String, Customer>,
    pub accounts: BTreeMap<String, Account>,
    pub transfers: BTreeMap<String, Transfer>,
    pub ledger: Vec<Posting>,
    pub receipts: BTreeMap<String, Receipt>,
    pub fault: Option<Fault>,
    pub pending: Vec<Scheduled>,
    pub next_seq: u64,
    pub review_policy: ReviewPolicy,
    pub next_transfer: u32,
    pub next_entry: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub product: Option<ProductState>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    Http {
        request: crate::HttpCall,
    },
    ProductRead {
        query: ProductRead,
    },
    Invoke {
        request_key: String,
        invocation: Invocation,
    },
    Advance {
        by_ms: i64,
    },
    Install {
        scenario: Scenario,
    },
    ListAccounts {
        after_id: Option<String>,
        limit: u32,
    },
    GetAccount {
        account_id: String,
    },
    CreateTransfer {
        request_key: String,
        payment: Payment,
    },
    GetTransfer {
        transfer_id: String,
    },
    FindTransfer {
        request_key: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Reply {
    pub status: u16,
    pub body: Value,
}
impl Reply {
    pub fn new(status: u16, body: Value) -> Self {
        Self { status, body }
    }
    pub fn error(status: u16, code: &str, message: &str) -> Self {
        Self::new(
            status,
            json!({"error":{"code":code,"message":message,"retryable":matches!(status,503|504)}}),
        )
    }
    pub fn missing() -> Self {
        Self::error(404, "not_found", "Record not found.")
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Outcome {
    pub reply: Reply,
    pub events: Vec<Event>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Event {
    ActionScheduled {
        actor: String,
        invocation: Invocation,
        due_ms: i64,
    },
    ActorRefused {
        actor: String,
        invocation: Invocation,
        reason: String,
        at: String,
    },
    RecordChanged {
        actor: String,
        action: String,
        collection: String,
        record_id: String,
        before: Option<Fields>,
        after: Fields,
        at: String,
    },
    FaultSet {
        fault: Option<Fault>,
        at: String,
    },
    TransferCreated {
        actor: String,
        transfer: Transfer,
    },
    LedgerPosted {
        posting: Posting,
    },
    ScenarioInstalled {
        scheduled: usize,
    },
    AccountStatusChanged {
        account_id: String,
        status: AccountStatus,
        at: String,
    },
    ReviewDecided {
        transfer: Transfer,
    },
    CustomerRefused {
        reason: String,
        at: String,
    },
    FaultConsumed {
        fault: Fault,
    },
}

pub fn seed(config: &WorldConfig) -> Result<WorldState, ConfigError> {
    if config.name.trim().is_empty() || config.name.chars().count() > 100 || config.name.chars().any(char::is_control) {
        return Err(KernelError::Invalid("name"));
    }
    if !matches!(
        (config.template.as_str(), config.product.is_some()),
        (BANK, false) | (PRODUCT, true)
    ) {
        return Err(KernelError::Invalid("template"));
    }
    if config.seed > i32::MAX as u32 {
        return Err(KernelError::Invalid("seed"));
    }
    if !(2..=100).contains(&config.account_count) {
        return Err(KernelError::Invalid("account_count"));
    }
    if !(1..=100_000_001).contains(&config.approval_threshold_paise) {
        return Err(KernelError::Invalid("approval_threshold_paise"));
    }
    if timestamp(&config.start_at, 0)? != config.start_at {
        return Err(KernelError::Invalid("start_at"));
    }
    let mut state = WorldState {
        product: config.product.clone().map(|data| ProductState {
            fixture_steps: BTreeMap::new(),
            data,
            receipts: BTreeMap::new(),
        }),
        version: VERSION,
        template: config.template.clone(),
        seed: config.seed,
        start_at: config.start_at.clone(),
        elapsed_ms: 0,
        approval_threshold_paise: config.approval_threshold_paise,
        customers: BTreeMap::new(),
        accounts: BTreeMap::new(),
        transfers: BTreeMap::new(),
        ledger: Vec::new(),
        receipts: BTreeMap::new(),
        next_transfer: 1,
        next_entry: 1,
        fault: None,
        pending: vec![],
        next_seq: 1,
        review_policy: ReviewPolicy::Allow,
    };
    if let Some(product) = &state.product {
        product.data.validate()?;
        if let Some(twin) = &product.data.twin {
            for scenario in twin.scenarios.values() {
                state.clone().install(scenario.clone(), &mut vec![])?;
            }
        }
    } else {
        for n in 1..=config.account_count {
            state.open_account(n);
        }
    }
    state.install(
        config.script.clone().unwrap_or_else(|| config.scenario.compile()),
        &mut vec![],
    )?;
    state.check()?;
    Ok(state)
}

pub fn apply(state: &mut WorldState, command: Command) -> Result<Outcome, KernelError> {
    let mut next = state.clone();
    let mut events = vec![];
    let reply = match command {
        Command::Http { request } => next.http(request, &mut events)?,
        Command::Advance { by_ms } => next.advance(by_ms, &mut events)?,
        Command::Install { scenario } => next.install(scenario, &mut events)?,
        Command::ProductRead { query } => next.product_read(query)?,
        Command::Invoke {
            request_key,
            invocation,
        } => next.invoke(invocation, Some(request_key), "agent", &mut events)?,
        _ if next.template != BANK => return Err(KernelError::Invalid("template")),
        Command::ListAccounts { after_id, limit } => next.list(after_id, limit)?,
        Command::GetAccount { account_id } => next.account(&account_id)?,
        Command::CreateTransfer { request_key, payment } => next.pay(request_key, payment, &mut events)?,
        Command::GetTransfer { transfer_id } => next.lookup(&transfer_id),
        Command::FindTransfer { request_key } => {
            validate_key(&request_key)?;
            next.receipts
                .get(&request_key)
                .map_or_else(Reply::missing, |receipt| next.lookup(&receipt.transfer.id))
        }
    };
    next.bytes()?;
    *state = next;
    Ok(Outcome { reply, events })
}

pub fn validate_key(key: &str) -> Result<(), KernelError> {
    if !(1..=96).contains(&key.len()) || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) {
        return Err(KernelError::Invalid("request_key"));
    }
    Ok(())
}

impl WorldState {
    pub fn now(&self) -> Result<String, KernelError> {
        timestamp(&self.start_at, self.elapsed_ms)
    }
    pub fn bytes(&self) -> Result<Vec<u8>, KernelError> {
        let data = serde_json::to_vec(self).map_err(|_| KernelError::Corrupt)?;
        if data.len() > MAX_STATE {
            return Err(KernelError::Capacity);
        }
        Ok(data)
    }
    pub fn digest(&self) -> Result<String, KernelError> {
        Ok(hex::encode(Sha256::digest(self.bytes()?)))
    }
}
