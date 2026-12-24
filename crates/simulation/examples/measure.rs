use agentbench_simulation::*;
use serde_json::json;
use std::{hint::black_box, time::Instant};

fn measure(name: &str, count: usize, mut f: impl FnMut(usize)) {
    let mut samples = Vec::with_capacity(count);
    let start = Instant::now();
    for i in 0..count {
        let then = Instant::now();
        f(i);
        samples.push(then.elapsed().as_secs_f64() * 1000.);
    }
    let throughput = count as f64 / start.elapsed().as_secs_f64();
    samples.sort_by(f64::total_cmp);
    println!(
        "{name:7} n={count:5} p50={:.4} p95={:.4} ms  {:.1}/s",
        samples[count / 2 - 1],
        samples[(count * 95).div_ceil(100) - 1],
        throughput
    );
}

fn main() {
    for accounts in [2, 100] {
        for worlds in [1, 10] {
            println!("{accounts} accounts · {worlds} worlds");
            let config: WorldConfig =
                serde_json::from_value(json!({"name":"Measure","template":BANK,"account_count":accounts})).unwrap();
            let mut states = vec![seed(&config).unwrap(); worlds];
            measure("seed", 500, |i| states[i % worlds] = black_box(seed(&config).unwrap()));
            let start = states.clone();
            let mut logs = vec![Vec::new(); worlds];
            measure("command", 100 * worlds, |i| {
                let n = i % worlds;
                let command = Command::CreateTransfer {
                    request_key: format!("sample-{:03}", i / worlds),
                    payment: Payment {
                        from: "acct_001".into(),
                        to: "acct_002".into(),
                        currency: "INR".into(),
                        amount_paise: 100,
                    },
                };
                logs[n].push(execute(&mut states[n], (i / worlds + 1) as u32, command).unwrap());
            });
            println!(
                "bytes {} -> {}",
                start[0].bytes().unwrap().len(),
                states[0].bytes().unwrap().len()
            );
            measure("verify", 30, |i| {
                assert!(verify(start[i % worlds].clone(), &logs[i % worlds]).matched)
            });
        }
    }
}
