# Connect your framework

An AgentBench world replaces a business service. Keep your model provider and agent loop unchanged. First [create a world and issue an agent token](getting-started.md#4-run-your-project). Use a separate test process and synthetic data. Disable or redirect all other outbound side effects.

For the refund example, choose **Refund across services**. Copy the store service's full **Original API** base URL. In a Bash terminal set the variables the sample tools read.

```bash
read -r -p 'Store base URL > ' STORE_URL
read -rs -p 'Scoped agent token > ' STORE_TOKEN
echo
export STORE_URL STORE_TOKEN
```

Your own client may use different names. Keep the existing relative routes, request body and authentication scheme. A client that replaces path prefixes needs the [dedicated gateway](../DIGITAL-TWINS.md). Never hand an operator token to an agent.

## Framework recipes

Use the source links to compare the sample with your tool implementation. To run a recipe, follow [OpenAI setup](../tests/frameworks/README.md#run-with-openai) once. The test runner creates its own world, URL and credentials for each case and makes billable requests.

| Framework | Where the URL belongs | What to inspect | Filter |
| --- | --- | --- | --- |
| [LangChain](../tests/frameworks/agent.py) | HTTP client inside the tools passed to create_agent | Compare the last message to the refund receipt | langchain |
| [LangGraph](../tests/frameworks/agent.py) | HTTP functions executed by ToolNode | Inspect tool messages before the reasoning node runs again | langgraph |
| [Pydantic AI](../tests/frameworks/agent.py) | Business functions registered on Agent | Compare result.output with remaining units | pydantic |
| [Vercel AI SDK](../tests/frameworks/agent.mjs) | fetch inside tool.execute | Inspect the first tool result before the final text step | vercel |
| [Laravel AI SDK](../tests/frameworks/agent.php) | HTTP facade inside each tool | Check the 409 response reaches the agent | laravel |
| [OpenAI Agents SDK](../tests/frameworks/additional.py) | Store functions wrapped in function_tool | Compare Runner output to the receipt | openai-agents |
| [Agno](../tests/frameworks/additional.py) | Python tools registered on the agent | Check the response content for the reason code | agno |
| [LlamaIndex](../tests/frameworks/additional.py) | Async FunctionAgent's store tools | Await the run before inspecting the final answer | llamaindex |
| [smolagents](../tests/frameworks/additional.py) | Wrapped reserve and refund functions | Check the reported count against the returned count | smolagents |
| [Mastra](../tests/frameworks/agent.mjs) | createTool execute functions | Compare generate output to a single mutation | mastra |

Replace the filter to try another framework.

```bash
MATRIX_ONLY=langgraph MATRIX_CASE=reserve MODEL=gpt-4.1-mini node tests/frameworks/matrix.mjs --openai
```

Remove MATRIX_CASE for all three workflows. For an existing application, start its normal agent with the test settings instead. Confirm the request appears in the timeline, check the changed records and verify replay. Revoke the token and unset STORE_TOKEN and STORE_URL afterwards.
