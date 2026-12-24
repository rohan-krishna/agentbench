// Check public contributions without a database, network access or live credentials.
use agentbench_simulation::{Command, WorldConfig, apply, seed};
use std::{env, fs};

fn main() {
    let path = env::args().nth(1).expect("provide a world JSON path");
    let source = fs::read_to_string(path).expect("read world");
    let config: WorldConfig = serde_json::from_str(&source).expect("parse world");
    assert!(
        serde_json::to_vec(&config).unwrap().len() <= 60000,
        "world exceeds library size limit"
    );
    if let Some(twin) = config.product.as_ref().and_then(|product| product.twin.as_ref()) {
        assert!(twin.fixtures.is_empty(), "remove private fixtures before publication");
    }
    let mut first = seed(&config).expect("validate world");
    let mut replay = seed(&config).unwrap();
    for by_ms in [30_000, 30_000] {
        let step = Command::Advance { by_ms };
        let a = apply(&mut first, step.clone()).expect("advance world");
        let b = apply(&mut replay, step).expect("repeat advance");
        assert_eq!(a.reply, b.reply);
        assert_eq!(first, replay);
    }
    println!("Valid starting state and reproducible first minute. Review data and business rules manually.");
}
