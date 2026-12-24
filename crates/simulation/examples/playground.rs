// The static playground replays a bounded list of actions from the starting snapshot.
use agentbench_simulation::{BANK, Command, Payment, Preset, WorldConfig, apply, seed};
use serde_json::json;
use std::cell::RefCell;

thread_local! {
    static OUTPUT: RefCell<Vec<u8>> = const {RefCell::new(Vec::new())};
}

#[unsafe(no_mangle)]
pub extern "C" fn simulate(scenario: u32, amount: u32, actions: u32) -> *const u8 {
    let preset = match scenario {
        1 => Preset::UnavailableBeforeCommit,
        2 => Preset::Normal,
        _ => Preset::TimeoutAfterCommit,
    };
    let config: WorldConfig = serde_json::from_value(json!({"name":"Demo","template":BANK,"scenario":preset})).unwrap();
    let mut state = seed(&config).unwrap();
    let mut steps = vec![];
    let mut key = 1;
    let mut remaining = actions;
    while remaining > 0 {
        let action = remaining & 3;
        remaining >>= 2;
        if action == 3 {
            key += 1;
        }
        let request_key = format!("pay-{key}");
        let command = if action == 2 {
            Command::FindTransfer { request_key }
        } else {
            Command::CreateTransfer {
                request_key,
                payment: Payment {
                    from: "acct_001".into(),
                    to: "acct_002".into(),
                    currency: "INR".into(),
                    amount_paise: i64::from(amount.clamp(1, 999)) * 100,
                },
            }
        };
        let exchange = apply(&mut state, command.clone()).unwrap();
        steps.push(json!({"command":command,"reply":exchange.reply}));
    }
    OUTPUT.with(|buffer| {
        let mut output = buffer.borrow_mut();
        *output = serde_json::to_vec(&json!({
            "steps":steps,"sender":state.accounts["acct_001"].balance_paise / 100,
            "recipient":state.accounts["acct_002"].balance_paise / 100,
            "payments":state.ledger.len()/2
        }))
        .unwrap();
        output.as_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn output_size() -> usize {
    OUTPUT.with(|buffer| buffer.borrow().len())
}
