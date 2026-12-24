use crate::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

impl WorldState {
    pub fn check(&self) -> Result<(), KernelError> {
        if self.version != VERSION || !matches!(self.template.as_str(), BANK | PRODUCT) {
            return Err(KernelError::Incompatible);
        }
        self.bytes()?;
        self.now()?;
        let mut sequences = BTreeSet::new();
        if self.elapsed_ms < 0
            || self.next_seq == 0
            || !(1..=100_000_001).contains(&self.approval_threshold_paise)
            || self.pending.len() > MAX_PENDING
            || !self.pending.windows(2).all(|w| w[0].order() < w[1].order())
            || self.pending.iter().any(|p| {
                p.due_ms <= self.elapsed_ms
                    || p.due_ms - self.elapsed_ms > HORIZON
                    || p.priority != p.action.priority()
                    || p.insertion_seq == 0
                    || p.insertion_seq >= self.next_seq
                    || !sequences.insert(p.insertion_seq)
            })
        {
            return Err(KernelError::Corrupt);
        }
        if self.template == PRODUCT {
            if !self.accounts.is_empty()
                || !self.transfers.is_empty()
                || !self.ledger.is_empty()
                || !self.receipts.is_empty()
                || !self.customers.is_empty()
                || self.review_policy != ReviewPolicy::Allow
            {
                return Err(KernelError::Corrupt);
            }
            return self.product.as_ref().ok_or(KernelError::Corrupt)?.check(&self.pending);
        }
        if self.product.is_some() {
            return Err(KernelError::Corrupt);
        }
        self.check_bank()
    }
    fn check_bank(&self) -> Result<(), KernelError> {
        let bad = KernelError::Corrupt;
        if !(2..=100).contains(&self.accounts.len())
            || self.accounts.len() != self.customers.len()
            || self.next_transfer as usize != self.transfers.len() + 1
            || self.next_entry as usize != self.ledger.len() + 1
            || self.transfers.len() != self.receipts.len()
            || self.transfers.len() > MAX_TRANSFERS
        {
            return Err(bad);
        }
        let mut balances = BTreeMap::new();
        let mut customers = BTreeSet::new();
        for (id, a) in &self.accounts {
            if &a.id != id
                || a.currency != "INR"
                || a.opening_balance_paise < 0
                || !customers.insert(&a.customer_id)
                || self.customers.get(&a.customer_id).is_none_or(|c| c.id != a.customer_id)
            {
                return Err(bad);
            }
            balances.insert(id, a.opening_balance_paise);
        }
        let mut posted = BTreeSet::new();
        for (i, pair) in self.ledger.chunks(2).enumerate() {
            let [debit, credit] = pair else { return Err(bad) };
            let t = self.transfers.get(&debit.transfer_id).ok_or(bad)?;
            if t.id != credit.transfer_id
                || !posted.insert(&t.id)
                || t.status != Status::Completed
                || debit.account_id != t.payment.from
                || credit.account_id != t.payment.to
                || debit.posted_at != credit.posted_at
                || debit.posted_at != *t.decided_at.as_ref().unwrap_or(&t.created_at)
                || debit.id != format!("entry_{:06}", 2 * i + 1)
                || credit.id != format!("entry_{:06}", 2 * i + 2)
                || credit.delta_paise != t.payment.amount_paise
                || credit.delta_paise <= 0
                || debit.delta_paise != -credit.delta_paise
            {
                return Err(bad);
            }
            for entry in pair {
                let b = balances.get_mut(&entry.account_id).ok_or(bad)?;
                *b = b.checked_add(entry.delta_paise).filter(|v| *v >= 0).ok_or(bad)?;
            }
        }
        if balances.into_iter().any(|(id, b)| self.accounts[id].balance_paise != b) {
            return Err(bad);
        }
        if self
            .transfers
            .iter()
            .enumerate()
            .any(|(i, (key, t))| *key != t.id || t.id != format!("tr_{:06}", i + 1))
        {
            return Err(bad);
        }
        let mut reviews = BTreeSet::new();
        for item in &self.pending {
            let valid = match &item.action {
                Action::Review { transfer_id } => {
                    let transfer = self.transfers.get(transfer_id).ok_or(bad)?;
                    reviews.insert(transfer_id)
                        && transfer.created_at == timestamp(&self.start_at, item.due_ms - 60000)?
                }
                Action::Freeze { account_id } | Action::Unfreeze { account_id } => {
                    self.accounts.contains_key(account_id)
                }
                Action::CustomerTransfer { payment } => {
                    self.accounts.contains_key(&payment.from)
                        && self.accounts.contains_key(&payment.to)
                        && payment.from != payment.to
                        && payment.currency == "INR"
                        && (1..self.approval_threshold_paise).contains(&payment.amount_paise)
                }
                Action::SetFault { .. } => true,
                Action::RunAction { .. } | Action::FollowUp { .. } => false,
            };
            if !valid {
                return Err(bad);
            }
        }
        let mut seen = BTreeSet::new();
        for r in self.receipts.values() {
            let t = self.transfers.get(&r.transfer.id).ok_or(bad)?;
            let p = &t.payment;
            if !seen.insert(&t.id)
                || t.id != r.transfer.id
                || p != &r.transfer.payment
                || t.created_at != r.transfer.created_at
                || r.transfer.reason.is_some()
                || r.transfer.decided_at.is_some()
                || p.from == p.to
                || !self.accounts.contains_key(&p.from)
                || !self.accounts.contains_key(&p.to)
                || p.currency != "INR"
                || !(1..=100_000_000).contains(&p.amount_paise)
                || (t.status == Status::Completed) != posted.contains(&t.id)
                || (t.status == Status::PendingApproval) != reviews.contains(&t.id)
                || (t.status == Status::Rejected) != t.reason.is_some()
                || (p.amount_paise < self.approval_threshold_paise && t.status != Status::Completed)
                || (p.amount_paise >= self.approval_threshold_paise && t.status != Status::PendingApproval)
                    != t.decided_at.is_some()
                || r.transfer.status
                    != if p.amount_paise >= self.approval_threshold_paise {
                        Status::PendingApproval
                    } else {
                        Status::Completed
                    }
            {
                return Err(bad);
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Exchange {
    pub step: u32,
    pub actor: String,
    pub command: Command,
    pub reply: Reply,
    pub events: Vec<Event>,
    pub before_ms: i64,
    pub after_ms: i64,
    pub digest: String,
}

impl Command {
    pub fn actor(&self) -> &'static str {
        match self {
            Self::Advance { .. } | Self::Install { .. } => "operator",
            _ => "agent",
        }
    }
}

pub fn execute(state: &mut WorldState, step: u32, mut command: Command) -> Result<Exchange, KernelError> {
    if !(1..=MAX_STEPS).contains(&step) {
        return Err(KernelError::Capacity);
    }
    if let Command::Http { request } = &mut command {
        state.sanitize_recorded_request(request);
    }
    let before_ms = state.elapsed_ms;
    let outcome = apply(state, command.clone())?;
    Ok(Exchange {
        step,
        actor: command.actor().into(),
        command,
        reply: outcome.reply,
        events: outcome.events,
        before_ms,
        after_ms: state.elapsed_ms,
        digest: state.digest()?,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Difference {
    pub step: u32,
    pub field: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Verification {
    pub matched: bool,
    pub through_step: u32,
    pub first_difference: Option<Difference>,
}
impl Verification {
    pub fn mismatch(step: u32, field: &str) -> Self {
        Self {
            matched: false,
            through_step: step.saturating_sub(1),
            first_difference: Some(Difference {
                step,
                field: field.into(),
            }),
        }
    }
}
pub fn verify(initial: WorldState, exchanges: &[Exchange]) -> Verification {
    replay(initial, exchanges).map_or_else(
        |report| report,
        |_| Verification {
            matched: true,
            through_step: exchanges.len() as u32,
            first_difference: None,
        },
    )
}
pub fn replay(initial: WorldState, exchanges: &[Exchange]) -> Result<WorldState, Verification> {
    let mut replay = Replay::start(initial)?;
    for exchange in exchanges {
        replay.push(exchange)?;
    }
    replay.finish()
}

/// Keeps just the reconstructed state while the caller reads the log in order.
pub struct Replay {
    state: WorldState,
    through: u32,
}
impl Replay {
    pub fn start(state: WorldState) -> Result<Self, Verification> {
        state.check().map_err(|_| Verification::mismatch(0, "initial_state"))?;
        Ok(Self { state, through: 0 })
    }

    pub fn push(&mut self, exchange: &Exchange) -> Result<(), Verification> {
        let step = self.through + 1;
        if step != exchange.step {
            return Err(Verification::mismatch(step, "step"));
        }
        let actual = execute(&mut self.state, step, exchange.command.clone())
            .map_err(|_| Verification::mismatch(step, "command"))?;
        let field = if actual.actor != exchange.actor {
            "actor"
        } else if actual.before_ms != exchange.before_ms {
            "before_ms"
        } else if actual.reply != exchange.reply {
            "reply"
        } else if actual.events != exchange.events {
            "events"
        } else if actual.after_ms != exchange.after_ms {
            "after_ms"
        } else if actual.digest != exchange.digest {
            "digest"
        } else {
            self.through = step;
            return Ok(());
        };
        Err(Verification::mismatch(step, field))
    }

    pub fn finish(self) -> Result<WorldState, Verification> {
        self.state
            .check()
            .map_err(|_| Verification::mismatch(self.through, "invariants"))?;
        Ok(self.state)
    }
}
