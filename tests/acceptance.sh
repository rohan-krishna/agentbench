#!/usr/bin/env bash
# Use the CI PostgreSQL service or a fresh, disposable local database.
set +x
set -euo pipefail
: "${DATABASE_URL:?Point DATABASE_URL at a fresh disposable PostgreSQL database}"
export APP_ENV=local APP_DEBUG=false BCRYPT_ROUNDS=4
export APP_URL=http://127.0.0.1:18080 AGENTBENCH_URL=http://127.0.0.1:18080
export APP_KEY="base64:$(openssl rand -base64 32)"
export AGENTBENCH_TEST_EMAIL="operator-$(openssl rand -hex 8)@example.test"
export AGENTBENCH_TEST_PASSWORD="$(openssl rand -hex 16)"
server=target/debug/agentbench
"$server" migrate

# Drive the same interactive bootstrap a developer uses. Never echo terminal traffic or tokens.
operator_token=$(expect -f - <<'EXPECT'
log_user 0
set timeout 30
spawn target/debug/agentbench worlds:operator
expect {
    "Operator email" {after 150; send -- "$env(AGENTBENCH_TEST_EMAIL)\r"}
    timeout {exit 1}
    eof {exit 1}
}
expect {
    "Password" {after 150; send -- "$env(AGENTBENCH_TEST_PASSWORD)\r"}
    timeout {exit 1}
    eof {exit 1}
}
expect {
    "Confirm password" {after 150; send -- "$env(AGENTBENCH_TEST_PASSWORD)\r"}
    timeout {exit 1}
    eof {exit 1}
}
expect {
    -re {([a-f0-9-]{36}\.[a-zA-Z0-9]{48})} {puts $expect_out(1,string); flush stdout}
    timeout {exit 1}
    eof {exit 1}
}
expect eof
EXPECT
)
if [[ ! "$operator_token" =~ ^[a-f0-9-]{36}\.[a-zA-Z0-9]{48}$ ]]; then
    echo "Operator bootstrap did not return a valid token." >&2
    exit 1
fi
"$server" serve --host 127.0.0.1 --port 18080 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..100}; do
    kill -0 "$pid"
    if curl -q -fs --noproxy '*' "$AGENTBENCH_URL/up" >/dev/null; then break; fi
    sleep 0.1
done
kill -0 "$pid"
curl -q -fsS --noproxy '*' "$AGENTBENCH_URL/up" >/dev/null
export AGENTBENCH_OPERATOR_TOKEN="$operator_token"
unset operator_token
if [[ "${AGENTBENCH_FRAMEWORKS:-0}" == 1 ]]; then
    node tests/frameworks/matrix.mjs
fi
if [[ "${AGENTBENCH_UPSTREAM:-0}" == 1 ]]; then
    node tests/frameworks/upstream-run.mjs
fi
examples/banking/demo.sh
node tests/openapi.mjs
node tests/live.mjs
node tests/gateway.mjs
node tests/record.mjs
node examples/evaluate.mjs examples/products/refund.twin.json --trace examples/products/refund.trace.json --advance 30000 -- node tests/twin-client.mjs
node examples/evaluate.mjs examples/products/refund.twin.json --advance 30000 -- python3 examples/products/refund_client.py
cargo test -p agentbench-mcp --test bridge --locked -- --ignored
node examples/showcase.mjs
unset AGENTBENCH_OPERATOR_TOKEN
AGENTBENCH_SHOWCASE=1 npm run test:browser
