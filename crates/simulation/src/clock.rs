use crate::KernelError;
use time::{Duration, OffsetDateTime, format_description::well_known::Rfc3339};

pub fn timestamp(start: &str, elapsed: i64) -> Result<String, KernelError> {
    if start.len() != 20 || !start.ends_with('Z') || !start.contains('T') {
        return Err(KernelError::Invalid("start_at"));
    }
    OffsetDateTime::parse(start, &Rfc3339)
        .ok()
        .and_then(|dt| dt.checked_add(Duration::milliseconds(elapsed)))
        .and_then(|dt| dt.format(&Rfc3339).ok())
        .ok_or(KernelError::Invalid("start_at"))
}

use crate::{AccountStatus, Action, Event, MAX_PENDING, Reply, WorldState};
impl WorldState {
    pub(crate) fn advance(&mut self, by_ms: i64, events: &mut Vec<Event>) -> Result<Reply, KernelError> {
        if !(1..=86_400_000).contains(&by_ms) {
            return Err(KernelError::Invalid("by_ms"));
        }
        let target = self.elapsed_ms.checked_add(by_ms).ok_or(KernelError::Capacity)?;
        let mut processed = 0;
        let mut event_bytes = 0;
        while self.pending.first().is_some_and(|item| item.due_ms <= target) {
            if processed >= MAX_PENDING {
                return Err(KernelError::Capacity);
            }
            let item = self.pending.remove(0);
            self.elapsed_ms = item.due_ms;
            processed += 1;
            let first = events.len();
            match item.action {
                Action::SetFault { fault } => {
                    self.fault = fault;
                    events.push(Event::FaultSet { fault, at: self.now()? });
                }
                Action::RunAction { actor, invocation } | Action::FollowUp { actor, invocation } => {
                    self.invoke(invocation, None, &actor, events)?;
                }
                Action::Review { transfer_id } => self.review(&transfer_id, events)?,
                Action::CustomerTransfer { payment } => self.scripted(payment, item.insertion_seq, events)?,
                Action::Freeze { account_id } => self.set_status(account_id, AccountStatus::Frozen, events)?,
                Action::Unfreeze { account_id } => self.set_status(account_id, AccountStatus::Active, events)?,
            }
            // A chain can touch the same large record many times while the final state stays small.
            event_bytes += serde_json::to_vec(&events[first..])
                .map_err(|_| KernelError::Corrupt)?
                .len();
            if event_bytes > crate::MAX_STATE {
                return Err(KernelError::Capacity);
            }
        }
        self.elapsed_ms = target;
        Ok(Reply::new(
            200,
            serde_json::json!({"virtual_time":self.now()?,"processed":processed}),
        ))
    }
    fn set_status(
        &mut self,
        account_id: String,
        status: AccountStatus,
        events: &mut Vec<Event>,
    ) -> Result<(), KernelError> {
        self.accounts.get_mut(&account_id).ok_or(KernelError::Corrupt)?.status = status;
        events.push(Event::AccountStatusChanged {
            account_id,
            status,
            at: self.now()?,
        });
        Ok(())
    }
}
