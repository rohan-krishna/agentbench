use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Preset {
    #[default]
    Normal,
    TimeoutAfterCommit,
    UnavailableBeforeCommit,
    ReviewRace,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Fault {
    TimeoutAfterCommit,
    UnavailableBeforeCommit,
}

use crate::{Event, Invocation, KernelError, Payment, Reply, WorldState, identifier, timestamp};
pub const MAX_PENDING: usize = 1_000;
pub const HORIZON: i64 = 30 * 86_400_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ReviewPolicy {
    Allow,
    Deny,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Scenario {
    pub version: u32,
    pub review_policy: ReviewPolicy,
    pub fault: Option<Fault>,
    pub events: Vec<Script>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Script {
    RunAction {
        after_ms: i64,
        actor: String,
        invocation: Invocation,
    },
    SetFault {
        after_ms: i64,
        fault: Option<Fault>,
    },
    Freeze {
        after_ms: i64,
        account_id: String,
    },
    Unfreeze {
        after_ms: i64,
        account_id: String,
    },
    CustomerTransfer {
        after_ms: i64,
        from: String,
        to: String,
        amount_paise: i64,
    },
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    FollowUp { actor: String, invocation: Invocation },
    RunAction { actor: String, invocation: Invocation },
    SetFault { fault: Option<Fault> },
    Freeze { account_id: String },
    Unfreeze { account_id: String },
    CustomerTransfer { payment: Payment },
    Review { transfer_id: String },
}
impl Action {
    pub fn priority(&self) -> u8 {
        match self {
            Self::SetFault { .. } => 5,
            Self::RunAction { .. } => 20,
            Self::FollowUp { .. } => 30,
            Self::Freeze { .. } | Self::Unfreeze { .. } => 10,
            Self::CustomerTransfer { .. } => 20,
            Self::Review { .. } => 30,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Scheduled {
    pub due_ms: i64,
    pub priority: u8,
    pub insertion_seq: u64,
    pub action: Action,
}
impl Scheduled {
    pub fn order(&self) -> (i64, u8, u64) {
        (self.due_ms, self.priority, self.insertion_seq)
    }
}

impl Preset {
    pub fn compile(self) -> Scenario {
        let mut s = Scenario {
            version: 1,
            review_policy: ReviewPolicy::Allow,
            fault: None,
            events: vec![],
        };
        match self {
            Self::Normal => {}
            Self::TimeoutAfterCommit => s.fault = Some(Fault::TimeoutAfterCommit),
            Self::UnavailableBeforeCommit => s.fault = Some(Fault::UnavailableBeforeCommit),
            Self::ReviewRace => {
                s.events = vec![
                    Script::Freeze {
                        after_ms: 60000,
                        account_id: "acct_001".into(),
                    },
                    Script::Unfreeze {
                        after_ms: 120000,
                        account_id: "acct_001".into(),
                    },
                ]
            }
        }
        s
    }
}

impl WorldState {
    pub(crate) fn install(&mut self, scenario: Scenario, events: &mut Vec<Event>) -> Result<Reply, KernelError> {
        if scenario.version != 1 {
            return Err(KernelError::Incompatible);
        }
        self.pending
            .retain(|item| matches!(item.action, Action::Review { .. } | Action::FollowUp { .. }));
        if scenario.events.len() + self.pending.len() > MAX_PENDING {
            return Err(KernelError::Capacity);
        }
        if self.product.is_some() && scenario.review_policy != ReviewPolicy::Allow {
            return Err(KernelError::Invalid("review_policy"));
        }
        self.review_policy = scenario.review_policy;
        self.fault = scenario.fault;
        let count = scenario.events.len();
        for script in scenario.events {
            let (delay, action) = match script {
                Script::SetFault { after_ms, fault } => (after_ms, Action::SetFault { fault }),
                Script::RunAction {
                    after_ms,
                    actor,
                    invocation,
                } => {
                    if !identifier(&actor) || matches!(actor.as_str(), "agent" | "operator") {
                        return Err(KernelError::Invalid("actor"));
                    }
                    self.product
                        .as_ref()
                        .ok_or(KernelError::Invalid("events"))?
                        .data
                        .validate_call(&invocation)?;
                    (after_ms, Action::RunAction { actor, invocation })
                }
                Script::Freeze { after_ms, account_id } => (after_ms, Action::Freeze { account_id }),
                Script::Unfreeze { after_ms, account_id } => (after_ms, Action::Unfreeze { account_id }),
                Script::CustomerTransfer {
                    after_ms,
                    from,
                    to,
                    amount_paise,
                } => {
                    if from == to
                        || !self.accounts.contains_key(&from)
                        || !self.accounts.contains_key(&to)
                        || !(1..self.approval_threshold_paise).contains(&amount_paise)
                    {
                        return Err(KernelError::Invalid("events"));
                    }
                    (
                        after_ms,
                        Action::CustomerTransfer {
                            payment: Payment {
                                from,
                                to,
                                amount_paise,
                                currency: "INR".into(),
                            },
                        },
                    )
                }
            };
            if let Action::Freeze { account_id } | Action::Unfreeze { account_id } = &action
                && !self.accounts.contains_key(account_id)
            {
                return Err(KernelError::Invalid("account_id"));
            }
            self.schedule(delay, action)?;
        }
        events.push(Event::ScenarioInstalled { scheduled: count });
        Ok(Reply::new(200, serde_json::json!({"scheduled":count})))
    }
    pub(crate) fn schedule(&mut self, delay: i64, action: Action) -> Result<(), KernelError> {
        if !(1..=HORIZON).contains(&delay) {
            return Err(KernelError::Invalid("after_ms"));
        }
        if self.pending.len() >= MAX_PENDING {
            return Err(KernelError::Capacity);
        }
        let due_ms = self.elapsed_ms.checked_add(delay).ok_or(KernelError::Capacity)?;
        timestamp(&self.start_at, due_ms)?;
        let item = Scheduled {
            due_ms,
            priority: action.priority(),
            insertion_seq: self.next_seq,
            action,
        };
        self.next_seq = self.next_seq.checked_add(1).ok_or(KernelError::Capacity)?;
        let index = self.pending.partition_point(|other| other.order() < item.order());
        self.pending.insert(index, item);
        Ok(())
    }
}
