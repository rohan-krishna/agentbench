# Ten agent frameworks, one HTTP contract

The [matrix](matrix.mjs) starts a loopback reference fixture for each agent. It checks the HTTP method, route, authorization and idempotency key before returning a synthetic business response. Then it runs the identical program against a new AgentBench world. Only `STORE_URL` and `STORE_TOKEN` change between runs. The model, task, tool declarations, transport code and framework stay fixed.

The same three cases run for every framework. Both targets use live inference. Cents and units vary across worlds so a fixed success payload fails the suite.

| Request | Outcome checked after 30 virtual seconds |
| --- | --- |
| Refund a paid order | Correct cents, refunded status, units returned to stock and a delayed notification |
| Refund a shipped order | HTTP 409 with the reason, unchanged order and inventory, no scheduled mail |
| Reserve three totes | Agent submits an integer quantity and reports remaining stock. A competing shopper then reserves one more unit. |

Each case checks the wire exchange, the intermediate state, three final state assertions and deterministic history replay. The runner revokes credentials in a finally block and retains the world for inspection. The Vercel example limits tool access to the first step so the second step reports the result.

| Entry point | SDK exercised | Version tested |
| --- | --- | --- |
| [Python](agent.py) | LangChain create_agent | 1.7.1 |
| [Python](agent.py) | LangGraph StateGraph and ToolNode | 1.3.6 |
| [Python](agent.py) | Pydantic AI Agent | 2.84.0 |
| [Node](agent.mjs) | Vercel AI SDK ToolLoopAgent | 7.1.18 |
| [PHP](agent.php) | Laravel AI SDK Promptable and HasTools | 1.7.0 |
| [Python](additional.py) | [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/models/) | 0.29.0 |
| [Python](additional.py) | [Agno](https://docs.agno.com/tools/tool-call-limit) | 3.3.6 |
| [Python](additional.py) | [LlamaIndex FunctionAgent](https://developers.llamaindex.ai/python/examples/agent/agent_workflow_basic/) | Core 0.14.26, OpenAI 0.9.1 |
| [Python](additional.py) | [Hugging Face smolagents](https://huggingface.co/docs/smolagents/en/reference/agents) | 1.26.1 |
| [Node](agent.mjs) | [Mastra](https://mastra.ai/docs/agents/tools) | 1.91.0 |

## Run with OpenAI

Use the hosted OpenAI API for all ten frameworks. This suite uses small agents built with each SDK. The [upstream examples](#unmodified-upstream-agents) are a separate suite. Start [AgentBench](../../docs/getting-started.md#start-the-local-server) and use a synthetic operator. From the repository root in Bash, install the extra SDKs and supply your local operator credential.

```bash
cd tests/frameworks
uv sync --frozen --extra openai-matrix --python 3.13
npm ci --ignore-scripts
composer install --no-interaction --no-scripts --no-plugins
cd ../..
export AGENTBENCH_URL=http://127.0.0.1:18080
read -rs -p 'AgentBench operator token > ' AGENTBENCH_OPERATOR_TOKEN
echo
export AGENTBENCH_OPERATOR_TOKEN
```

Set `OPENAI_API_KEY` through a secret manager, or point `OPENAI_KEY_FILE` at an existing dotenv file containing that key. The file takes precedence. No need to source the file or export the other project's settings.

```bash
export OPENAI_KEY_FILE="$HOME/path/to/your/project/.env"
MATRIX_ONLY=mastra MODEL=gpt-4.1-mini node tests/frameworks/matrix.mjs --openai
```

This makes **billable requests**. One framework runs three cases twice and usually uses 12 completions. A full run creates 30 private worlds per model. To run both models across all ten frameworks, omit the filter.

```bash
for model in gpt-4.1-mini gpt-4o-mini; do
    MODEL="$model" node tests/frameworks/matrix.mjs --openai || break
done
unset OPENAI_KEY_FILE AGENTBENCH_OPERATOR_TOKEN
```

Set `MATRIX_CASE` to `paid`, `shipped` or `reserve` for one scenario. Filter frameworks with a comma-separated `MATRIX_ONLY` list. Valid names are `langchain`, `langgraph`, `pydantic`, `vercel`, `laravel`, `openai-agents`, `agno`, `llamaindex`, `smolagents` and `mastra`. The runner exits nonzero on failure. It prints the provider-returned model version, successful response count and token usage.

The [local relay](openai.mjs) sends synthetic tasks, tool definitions and results to OpenAI Chat Completions using the chosen model. It sets `store: false`, temperature zero, up to 300 completion tokens per response and four requests per agent process. Each child receives a temporary relay credential and a separate service credential. The paid mode has no local model fallback. Keep the test code and dependencies trusted. Child processes still have your OS user's filesystem permissions.

### Hosted model results

Each model ran the same three workflows on each of ten SDKs. One case means a reference run and a twin run with the same agent code. All ten frameworks used the real Chat Completions endpoint through the credential relay.

| Model snapshot | First completed attempts | Targeted retry |
| --- | --- | --- |
| `gpt-4.1-mini-2025-04-14` | 30/30 | None |
| `gpt-4o-mini-2024-07-18` | 29/30 | 1/1 |

In the failed smolagents reservation, 40 units were available and the agent reserved three. The simulator returned 37 available and three reserved. The model reported 34. The exchange replayed correctly, and the unchanged case passed on retry. A single pass gives no estimate of reliability. The first LlamaIndex launch also needed a correction to the asynchronous Python runner before it made any model calls.

To repeat just the failed case, use the credentials above and run the following from the project root.

```bash
MATRIX_ONLY=smolagents MATRIX_CASE=reserve MODEL=gpt-4o-mini node tests/frameworks/matrix.mjs --openai
```

## Reproduce locally

For the original five SDKs with local inference, use Node 24.2 or newer, Python 3.12, uv, Composer, PHP compatible with the lockfile (tested on 8.5), and a local Ollama installation. From the repository root install the isolated test dependencies.

```sh
cd tests/frameworks
uv sync --frozen
npm ci --ignore-scripts
composer install --no-interaction --no-scripts --no-plugins
cd ../..
```

In another terminal run `OLLAMA_HOST=127.0.0.1:18531 OLLAMA_NO_CLOUD=1 ollama serve`. Then run the following in your test terminal.

```sh
OLLAMA_HOST=127.0.0.1:18531 ollama pull qwen2.5:7b
node tests/frameworks/matrix.mjs --reference-only
```

For the paired run, start the app on loopback port 18080 or 8000, supply an operator token through your shell's secret handling, then run this command.

```sh
AGENTBENCH_URL=http://127.0.0.1:18080 node tests/frameworks/matrix.mjs
```

Alternatively set `AGENTBENCH_FRAMEWORKS=1` when running [acceptance](../acceptance.sh) with its isolated database and server. The real model suite is opt-in because it requires all three language environments and a running inference service. Use `MODEL_URL` and `MODEL` for another local OpenAI-compatible model with tool calling. The runner restricts the model URL to loopback and passes only HOME, PATH, the model parameters, task, service URL and scoped credential to each child. Agent processes run as the current user.

These are purpose-built example agents using live model inference. The reference service is a controlled fixture. There is no production traffic, training or inference mock. The paired run is separate from the [gateway tests](../gateway.mjs) and [browser contract tests](../browser/worlds.spec.ts).

## Unmodified upstream agents

Use the dependencies above, a running loopback Ollama server and a disposable PostgreSQL database. The Vercel example uses native TypeScript support in Node (tested with Node 26). Build the app and frontend first. Fetching checks each source file against the pinned SHA-256 in [sources.json](sources.json). The runner rechecks those bytes on every run. Review third-party code before executing it. The child environment is restricted, but processes have the current user's filesystem access.

```sh
cargo build --locked
npm run build
node tests/frameworks/upstream-run.mjs --fetch
OLLAMA_HOST=127.0.0.1:18531 ollama pull qwen2.5:7b
# Export DATABASE_URL for a fresh test database first.
AGENTBENCH_UPSTREAM=1 bash tests/acceptance.sh
```

For just the reference run use `node tests/frameworks/upstream-run.mjs --reference-only`. With an existing local server set `AGENTBENCH_URL` and `AGENTBENCH_OPERATOR_TOKEN` as above and run without flags. Filter with `ONLY=langchain,pydantic`.

| Agent | Checks | Source |
| --- | --- | --- |
| LangChain SQL agent | Query synthetic SQLite rows for North sales (79) and lowest regional total (West, 18). Require SQL tool observations. | [Community toolkit](https://github.com/langchain-ai/langchain-community/blob/main/libs/community/langchain_community/agent_toolkits/sql/base.py) from uv.lock |
| LangGraph ReAct | Route a duplicate charge to Billing and extract shipment BX707 using supplied text. Search stays disabled by instruction. | [React agent template](https://github.com/langchain-ai/react-agent/tree/f4795e42c9911d562362f1dc53f2bda40dcc3dc8) |
| Pydantic AI | Read the customer's $123.45 balance and check the lost-card blocking recommendation. Uses the example's own in-memory database. | [Bank support](https://github.com/pydantic/pydantic-ai/blob/d9f242980ba119343707d837e9a2251b7578eab5/examples/pydantic_ai_examples/bank_support.py) |
| Vercel AI SDK | Extract cancellation ID BZ204 and compute 59 remaining items. | [OpenAI basic agent](https://github.com/vercel/ai/blob/a6453902e6d0b793907e8f891ff87bd0a3de7972/examples/ai-e2e-next/agent/openai/basic-agent.ts) |
| [Laravel AI SDK](upstream.php) | Title a duplicate billing conversation and summarize a 164-package dispatch. | [ConversationTitleAgent and SummarizeAgent](https://github.com/laravel/ai/tree/v1.7.0/src/Agents) from composer.lock |

These are upstream library agents and examples invoked by test drivers. Each pair changes only the OpenAI-compatible endpoint and credential. The first run uses local inference. A loopback adapter maps requested model names to Qwen at temperature zero. For required Responses tool calls it uses [schema-constrained generation](required-tools.mjs) and explicit instructions to include amounts in the advice. No paid provider calls are needed. The second run still uses live inference through the recording proxy. The third consumes that recording in a fresh world. The runner checks the task outcomes, identical stdout, consumed requests and history verification, then revokes the credential. Model behavior can vary across Ollama builds.

This measures protocol compatibility and repeatability. The agents' in-process tools and databases stay local. No remote search, actual card blocking, warehouse operations or provider streaming is exercised. Use the separate business workflow matrix for live inference with a state-changing HTTP product dependency.

### Continuous checks

The [CI workflow](../../.github/workflows/ci.yml) runs weekly without a model. Only manual dispatch with the local_inference option enabled downloads pinned upstream files and runs local Qwen inference in a container. Update source revisions and hashes together after reviewing changes. Ordinary pull requests exercise the recorder, synthetic stream, delayed callbacks and dynamic conversion without downloading a model. Run the whole local suite with the dependencies above and a fresh disposable database.

```sh
AGENTBENCH_FRAMEWORKS=1 AGENTBENCH_UPSTREAM=1 LIVE_STREAM=1 bash tests/acceptance.sh
```
