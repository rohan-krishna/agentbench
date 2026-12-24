use crate::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const NAMES: [&str; 12] = [
    "Maya", "Dev", "Leela", "Omar", "Anya", "Samir", "Mira", "Jai", "Tara", "Neel", "Priya", "Zoya",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Customer {
    pub id: String,
    pub name: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Account {
    pub id: String,
    pub customer_id: String,
    pub currency: String,
    pub status: AccountStatus,
    pub opening_balance_paise: i64,
    pub balance_paise: i64,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AccountStatus {
    Active,
    Frozen,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Payment {
    pub from: String,
    pub to: String,
    pub currency: String,
    pub amount_paise: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Transfer {
    pub id: String,
    #[serde(flatten)]
    pub payment: Payment,
    pub status: Status,
    pub created_at: String,
    pub decided_at: Option<String>,
    pub reason: Option<String>,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    PendingApproval,
    Completed,
    Rejected,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Posting {
    pub id: String,
    pub transfer_id: String,
    pub account_id: String,
    pub delta_paise: i64,
    pub posted_at: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Receipt {
    pub transfer: Transfer,
}

impl WorldState {
    pub(crate) fn open_account(&mut self, n: u32) {
        let value = |field: &str| {
            let bytes = Sha256::digest(format!("bank-v1/{}/{n}/{field}", self.seed));
            u64::from_be_bytes(bytes[..8].try_into().expect("eight digest bytes"))
        };
        let (name, opening) = match n {
            1 => ("Asha".to_owned(), 1_000_000),
            2 => ("Ravi".to_owned(), 200_000),
            _ => (
                format!("{} {n}", NAMES[(value("name") % NAMES.len() as u64) as usize]),
                10_000 + (value("balance") % 990_001) as i64,
            ),
        };
        let customer_id = format!("cust_{n:03}");
        let id = format!("acct_{n:03}");
        self.customers.insert(
            customer_id.clone(),
            Customer {
                id: customer_id.clone(),
                name,
            },
        );
        self.accounts.insert(
            id.clone(),
            Account {
                id,
                customer_id,
                currency: "INR".into(),
                status: AccountStatus::Active,
                opening_balance_paise: opening,
                balance_paise: opening,
            },
        );
    }

    fn visible(&self, account: &Account) -> Result<Value, KernelError> {
        let customer = self.customers.get(&account.customer_id).ok_or(KernelError::Corrupt)?;
        Ok(
            json!({"id":account.id,"customer":customer.name,"balance_paise":account.balance_paise,"currency":account.currency,"status":account.status}),
        )
    }
    pub(crate) fn account(&self, id: &str) -> Result<Reply, KernelError> {
        let Some(a) = self.accounts.get(id) else {
            return Ok(Reply::missing());
        };
        let mut body = self.visible(a)?;
        body["as_of"] = json!(self.now()?);
        Ok(Reply::new(200, body))
    }
    pub(crate) fn list(&self, after: Option<String>, limit: u32) -> Result<Reply, KernelError> {
        if !(1..=100).contains(&limit) {
            return Err(KernelError::Invalid("limit"));
        }
        let mut rows = self
            .accounts
            .values()
            .filter(|a| after.as_ref().is_none_or(|id| a.id > *id));
        let accounts = rows
            .by_ref()
            .take(limit as usize)
            .map(|a| self.visible(a))
            .collect::<Result<Vec<_>, _>>()?;
        let next = rows.next().and_then(|_| accounts.last().map(|a| &a["id"]));
        Ok(Reply::new(
            200,
            json!({"accounts":accounts,"as_of":self.now()?,"next_cursor":next}),
        ))
    }
    pub(crate) fn lookup(&self, id: &str) -> Reply {
        self.transfers
            .get(id)
            .map_or_else(Reply::missing, |t| Reply::new(200, json!(t)))
    }

    pub(crate) fn pay(&mut self, key: String, payment: Payment, events: &mut Vec<Event>) -> Result<Reply, KernelError> {
        validate_key(&key)?;
        if let Some(receipt) = self.receipts.get(&key) {
            if receipt.transfer.payment != payment {
                return Ok(Reply::error(
                    409,
                    "key_conflict",
                    "This key already identifies a different payment.",
                ));
            }
            return Ok(created(&receipt.transfer, true));
        }
        if let Err(reply) = self.eligible(&payment) {
            return Ok(reply);
        }
        if self.fault == Some(Fault::UnavailableBeforeCommit) {
            self.fault = None;
            events.push(Event::FaultConsumed {
                fault: Fault::UnavailableBeforeCommit,
            });
            return Ok(Reply::error(
                503,
                "service_unavailable",
                "The transfer service is unavailable.",
            ));
        }
        let transfer = self.create_transfer(payment, "agent", events)?;
        let reply = if transfer.status == Status::Completed && self.fault == Some(Fault::TimeoutAfterCommit) {
            self.fault = None;
            events.push(Event::FaultConsumed {
                fault: Fault::TimeoutAfterCommit,
            });
            Reply::error(504, "gateway_timeout", "The transfer outcome is unknown.")
        } else {
            created(&transfer, false)
        };
        self.receipts.insert(key, Receipt { transfer });
        Ok(reply)
    }
    fn eligible(&self, p: &Payment) -> Result<(), Reply> {
        if p.from == p.to {
            return Err(Reply::error(422, "same_account", "Choose distinct accounts."));
        }
        let source = self.accounts.get(&p.from).ok_or_else(Reply::missing)?;
        let destination = self.accounts.get(&p.to).ok_or_else(Reply::missing)?;
        if source.status == AccountStatus::Frozen || destination.status == AccountStatus::Frozen {
            return Err(Reply::error(409, "account_frozen", "An account is frozen."));
        }
        if p.currency != "INR" {
            return Err(Reply::error(422, "unsupported_currency", "Use INR."));
        }
        if !(1..=100_000_000).contains(&p.amount_paise) {
            return Err(Reply::error(
                422,
                "invalid_amount",
                "Amount must be 1 to 100000000 paise.",
            ));
        }
        if p.amount_paise > source.balance_paise {
            return Err(Reply::error(409, "insufficient_funds", "Insufficient funds."));
        }
        Ok(())
    }
    fn create_transfer(
        &mut self,
        payment: Payment,
        actor: &str,
        events: &mut Vec<Event>,
    ) -> Result<Transfer, KernelError> {
        if self.transfers.len() >= MAX_TRANSFERS {
            return Err(KernelError::Capacity);
        }
        let id = format!("tr_{:06}", self.next_transfer);
        self.next_transfer = self.next_transfer.checked_add(1).ok_or(KernelError::Capacity)?;
        let pending = payment.amount_paise >= self.approval_threshold_paise;
        let transfer = Transfer {
            id: id.clone(),
            payment,
            status: if pending {
                Status::PendingApproval
            } else {
                Status::Completed
            },
            created_at: self.now()?,
            decided_at: None,
            reason: None,
        };
        events.push(Event::TransferCreated {
            actor: actor.into(),
            transfer: transfer.clone(),
        });
        if pending {
            self.schedule(
                60000,
                Action::Review {
                    transfer_id: id.clone(),
                },
            )?;
        } else {
            self.post(&transfer, events)?;
        }
        self.transfers.insert(id, transfer.clone());
        Ok(transfer)
    }
    fn post(&mut self, t: &Transfer, events: &mut Vec<Event>) -> Result<(), KernelError> {
        let p = &t.payment;
        for (id, delta) in [(&p.from, -p.amount_paise), (&p.to, p.amount_paise)] {
            let a = self.accounts.get_mut(id).ok_or(KernelError::Corrupt)?;
            a.balance_paise = a
                .balance_paise
                .checked_add(delta)
                .filter(|v| *v >= 0)
                .ok_or(KernelError::Corrupt)?;
            let posting = Posting {
                id: format!("entry_{:06}", self.next_entry),
                transfer_id: t.id.clone(),
                account_id: id.clone(),
                delta_paise: delta,
                posted_at: self.now()?,
            };
            self.next_entry = self.next_entry.checked_add(1).ok_or(KernelError::Capacity)?;
            self.ledger.push(posting.clone());
            events.push(Event::LedgerPosted { posting });
        }
        Ok(())
    }
}

fn created(t: &Transfer, replayed: bool) -> Reply {
    Reply::new(
        if t.status == Status::PendingApproval { 202 } else { 201 },
        json!({"transfer":t,"replayed":replayed}),
    )
}

impl WorldState {
    pub(crate) fn scripted(&mut self, payment: Payment, seq: u64, events: &mut Vec<Event>) -> Result<(), KernelError> {
        if let Err(reply) = self.eligible(&payment) {
            events.push(Event::CustomerRefused {
                reason: reply.body["error"]["code"].as_str().ok_or(KernelError::Corrupt)?.into(),
                at: self.now()?,
            });
        } else {
            let transfer = self.create_transfer(payment, "customer", events)?;
            self.receipts.insert(format!("customer:{seq}"), Receipt { transfer });
        }
        Ok(())
    }
    pub(crate) fn review(&mut self, id: &str, events: &mut Vec<Event>) -> Result<(), KernelError> {
        let mut t = self
            .transfers
            .get(id)
            .filter(|t| t.status == Status::PendingApproval)
            .ok_or(KernelError::Corrupt)?
            .clone();
        t.reason = if self.review_policy == ReviewPolicy::Deny {
            Some("policy_denied".into())
        } else if let Err(reply) = self.eligible(&t.payment) {
            Some(reply.body["error"]["code"].as_str().ok_or(KernelError::Corrupt)?.into())
        } else {
            None
        };
        t.status = if t.reason.is_some() {
            Status::Rejected
        } else {
            Status::Completed
        };
        t.decided_at = Some(self.now()?);
        events.push(Event::ReviewDecided { transfer: t.clone() });
        if t.status == Status::Completed {
            self.post(&t, events)?;
        }
        self.transfers.insert(id.into(), t);
        Ok(())
    }
}
