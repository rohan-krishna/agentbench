#!/usr/bin/env bash
# Exercise real first-run prompts through a terminal, keeping the token out of CI logs.
set -euo pipefail
export BENCH_TEAM="test-$(openssl rand -hex 5)" BENCH_PORT="${BENCH_PORT:-18472}"
export AGENTBENCH_TEST_EMAIL=demo@example.test AGENTBENCH_TEST_PASSWORD="$(openssl rand -hex 20)"
trap './launch stop' EXIT
expect -f - <<'EXPECT'
log_user 0
set timeout 1200
spawn ./launch
expect {
    "Operator email" {after 200;send "$env(AGENTBENCH_TEST_EMAIL)\r"}
    eof {exit 1}
    timeout {exit 1}
}
set timeout 45
expect {
    "Password" {after 200;send "$env(AGENTBENCH_TEST_PASSWORD)\r"}
    timeout {exit 1}
    eof {exit 1}
}
expect {
    "Confirm password" {after 200;send "$env(AGENTBENCH_TEST_PASSWORD)\r"}
    timeout {exit 1}
    eof {exit 1}
}
expect {
    "Open http://127.0.0.1:$env(BENCH_PORT)/worlds" {puts "Created operator"}
    timeout {exit 1}
    eof {exit 1}
}
EXPECT
./launch stop
./launch
node --input-type=module <<'NODE'
import {chromium,expect} from '@playwright/test';
const browser=await chromium.launch({channel:process.env.AGENTBENCH_CHROME?'chrome':undefined});
try{
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:'+process.env.BENCH_PORT+'/worlds');
    await page.getByLabel('Email').fill(process.env.AGENTBENCH_TEST_EMAIL);
    await page.getByLabel('Password').fill(process.env.AGENTBENCH_TEST_PASSWORD);
    await page.getByLabel('Password').press('Enter');
    await expect(page.getByRole('heading',{name:'Worlds',exact:true})).toBeVisible();
    await page.goto('http://127.0.0.1:'+process.env.BENCH_PORT+'/marketplace');
    await expect(page.getByText('Rail reservations',{exact:true}).first()).toBeVisible();
    console.log('Logged in after restart and loaded the starter marketplace.');
}finally{await browser.close()}
NODE
