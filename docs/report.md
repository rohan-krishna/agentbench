# Framework compatibility report

Ten SDKs, three workflows and two OpenAI model snapshots produced **59 passing cases out of 60 on the first complete runs**. The one failure passed on a targeted retry. This is a functional check of these specific tool clients. A single run cannot establish a framework's reliability.

| Model | Paid refund | Shipped refund | Stock reservation |
| --- | --- | --- | --- |
| gpt-4.1-mini-2025-04-14 | 10/10 | 10/10 | 10/10 |
| gpt-4o-mini-2024-07-18 | 10/10 | 10/10 | 9/10 |

## How it worked

We used purpose-built agents with LangChain, LangGraph, Pydantic AI, Vercel AI SDK, Laravel AI SDK, OpenAI Agents SDK, Agno, LlamaIndex, smolagents and Mastra. Each case ran the same agent against a reference store and a simulated store. Only the store URL and credentials changed between targets. The model ran through an OpenAI credential relay. We checked tool requests, state changes, delayed work, replay and the final answer.

## Why the failed case matters

The smolagents run on GPT-4o mini reserved three of 40 items. The store returned 37 available. The agent reported 34. Checking the request alone would have missed that error. The retry used the same prompt and passed. An earlier LlamaIndex runner startup error was fixed before inference.

## Reproduce

Follow the [setup, versions and methodology](../tests/frameworks/README.md#run-with-openai). With the server and dependencies ready, run this from the repository root. Both commands incur OpenAI usage charges. Current aliases may resolve to different snapshots.

```bash
MODEL=gpt-4.1-mini node tests/frameworks/matrix.mjs --openai
MODEL=gpt-4o-mini node tests/frameworks/matrix.mjs --openai
```

The [integration recipes](integrations.md) show how to isolate one SDK. Direct database writes and clients with fixed hosts need additional isolation. Generated OpenAPI behavior needs review against the real product.
