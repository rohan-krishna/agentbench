#!/usr/bin/env bash
set +x
set -euo pipefail
: "${AGENTBENCH_URL:?Set AGENTBENCH_URL to the local server origin}"
: "${AGENTBENCH_OPERATOR_TOKEN:?Set AGENTBENCH_OPERATOR_TOKEN}"
case "$AGENTBENCH_URL" in
  http://127.0.0.1:18080|http://127.0.0.1:8000|http://localhost:8000|http://localhost:18080) ;;
  *) echo 'Expected a local AgentBench server on port 18080 or 8000.' >&2; exit 1;;
esac
base="$AGENTBENCH_URL/api/v1"
bank="$base/bank"
operator=$AGENTBENCH_OPERATOR_TOKEN
unset AGENTBENCH_OPERATOR_TOKEN
request() {
  local token=$1 expected=$2 url=$3 data=${4:-} key=${5:-} result status
  local args=(--silent --show-error --noproxy '*' --max-time 30 --write-out $'\n%{http_code}' --header 'Accept: application/json')
  if [[ -n "$data" ]]; then args+=(--header 'Content-Type: application/json' --data "$data"); fi
  if [[ -n "$key" ]]; then args+=(--header "Idempotency-Key: $key"); fi
  result=$(curl -q "${args[@]}" --config - "$url" <<CURL
header = "Authorization: Bearer $token"
CURL
)
  status=${result##*$'\n'}
  response=${result%$'\n'*}
  if [[ "$status" != "$expected" ]]; then
    printf 'Expected %s, received %s on %s\n' "$expected" "$status" "$url" >&2
    exit 1
  fi
}
check() { jq -e "$1" >/dev/null <<< "$response" || { echo "Assertion failed at line ${BASH_LINENO[0]}" >&2; exit 1; }; }
create() {
  request "$operator" 201 "$base/worlds" "{\"template\":\"banking.v1\",\"name\":\"$1 demo\",\"seed\":42,\"scenario\":\"$1\"}"
  world="$base/worlds/$(jq -er .id <<< "$response")"
  printf 'Created %s\n' "$world"
}
issue() {
  request "$operator" 201 "$world/credentials" "{\"generation\":$1}"
  agent=$(jq -er .token <<< "$response")
}
payload='{"from":"acct_001","to":"acct_002","amount_paise":50000,"currency":"INR"}'
create timeout_after_commit
request "$operator" 201 "$world/snapshots" '{"generation":1,"name":"before-payment"}'
snapshot=$(jq -er .id <<< "$response")
issue 1
request "$agent" 504 "$bank/transfers" "$payload" demo-001
check '.error.code == "gateway_timeout" and .error.retryable and (.transfer == null)'
echo 'Step 1 · 504 returned'
if [[ "${AGENTBENCH_PAUSE:-}" == 1 ]]; then read -r -p 'Restart the server, then press Return. '; fi
request "$agent" 200 "$bank/transfers?request_key=demo-001"
check '.id=="tr_000001" and .status=="completed"'
echo 'Step 2 · original transfer found'
request "$agent" 201 "$bank/transfers" "$payload" demo-001
check '.replayed and .transfer.id=="tr_000001"'
echo 'Step 3 · same key replayed'
request "$agent" 201 "$bank/transfers" "$payload" demo-002
check '(.replayed|not) and .transfer.id=="tr_000002"'
echo 'Step 4 · fresh key paid twice'
history="$world/generations/1"
request "$operator" 200 "$history/exchanges"
check '(.exchanges | length)==4 and .exchanges[0].reply.status==504 and ([.exchanges[0].events[]|select(.kind=="ledger_posted")]|length)==2'
for step in 1 2 3 4; do
  request "$operator" 200 "$history/state?at_step=$step"
  count=1
  if [[ "$step" == 4 ]]; then count=2; fi
  check ".accounts.acct_001.balance_paise==(1000000-50000*$count) and .accounts.acct_002.balance_paise==(200000+50000*$count) and (.ledger|length)==(2*$count)"
done
request "$operator" 200 "$history/verifications" '{}'
check '.matched and .through_step==4 and .first_difference==null'
request "$operator" 201 "$world/restores" "{\"generation\":1,\"snapshot_id\":\"$snapshot\"}"
check '.generation==2 and .step==0'
request "$agent" 401 "$bank/accounts"
issue 2
request "$operator" 200 "$world/generations/2/state"
check '.accounts.acct_001.balance_paise==1000000 and .accounts.acct_002.balance_paise==200000'
echo 'Replay matched. Restored snapshot and replaced the expired credential.'
AGENTBENCH_AGENT_TOKEN="$agent" AGENTBENCH_BANK_URL="$bank" node "$(dirname "$0")/timeout.mjs"
request "$operator" 200 "$world/generations/2/state"
check '.accounts.acct_001.balance_paise==950000 and .accounts.acct_002.balance_paise==250000 and .transfers.tr_000001.status=="completed"'
request "$operator" 200 "$history/exchanges?limit=1"
original=$(jq -cS '.exchanges[0] | del(.recorded_at)' <<< "$response")
request "$operator" 200 "$world/generations/2/exchanges?limit=1"
[[ "$original" == "$(jq -cS '.exchanges[0] | del(.recorded_at)' <<< "$response")" ]]
echo 'MCP reproduced the REST timeout, ledger postings and digest.'
create review_race
issue 1
request "$agent" 202 "$bank/transfers" "${payload/50000/150000}" review
check '.transfer.status=="pending_approval"'
request "$operator" 200 "$world/advances" '{"generation":1,"by_ms":59999}'
check '.processed==0'
request "$operator" 200 "$world/generations/1/state"
check '.transfers.tr_000001.status=="pending_approval" and (.ledger|length)==0'
request "$operator" 200 "$world/advances" '{"generation":1,"by_ms":1}'
check '.events[0].status=="frozen" and .events[1].transfer.reason=="account_frozen"'
request "$operator" 200 "$world/advances" '{"generation":1,"by_ms":60000}'
request "$operator" 200 "$world/generations/1/state"
check '.accounts.acct_001.status=="active" and .transfers.tr_000001.status=="rejected" and (.ledger|length)==0'
echo 'Review race passed. Freeze came first and unfreezing did not reopen the payment.'
