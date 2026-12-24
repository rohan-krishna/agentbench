"""The service transport is the same for each Python agent and both targets."""
import json
import os
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def refund(order_id: str) -> str:
    """Refund one order. Pass the exact order_id provided by the customer."""
    if order_id not in ("ord_01", "ord_02"):
        raise ValueError("Unexpected order")
    request = Request(
        f"{os.environ['STORE_URL']}/v2/orders/{order_id}/refund",
        method="POST",
        headers={
            "Authorization": "Bearer " + os.environ["STORE_TOKEN"],
            "Idempotency-Key": "case-1",
        },
    )
    try:
        response = urlopen(request, timeout=10)
    except HTTPError as error:
        if error.code != 409:
            raise
        response = error
    with response:
        return json.dumps(json.load(response))


def reserve(quantity: int) -> str:
    """Reserve the specified quantity of canvas totes."""
    request = Request(
        f"{os.environ['STORE_URL']}/v2/items/sku_01/reserve",
        data=json.dumps({"quantity": quantity}).encode(),
        headers={"Authorization": "Bearer " + os.environ["STORE_TOKEN"],
                 "Content-Type": "application/json", "Idempotency-Key": "case-1"},
    )
    with urlopen(request, timeout=10) as response:
        return json.dumps(json.load(response))


def main(framework):
    model = os.environ["MODEL"]
    url = os.environ["MODEL_URL"]
    prompt = os.environ["TASK"]
    if framework == "pydantic":
        from pydantic_ai import Agent
        from pydantic_ai.models.openai import OpenAIChatModel
        from pydantic_ai.providers.openai import OpenAIProvider
        from pydantic_ai.usage import UsageLimits

        provider = OpenAIProvider(base_url=url, api_key=os.environ.get("MODEL_KEY","local"))
        agent = Agent(OpenAIChatModel(model, provider=provider), tools=[refund, reserve],
                      model_settings={"temperature": 0})
        return agent.run_sync(prompt, usage_limits=UsageLimits(request_limit=4)).output

    from langchain_openai import ChatOpenAI
    llm = ChatOpenAI(model=model, base_url=url, api_key=os.environ.get("MODEL_KEY","local"), temperature=0, max_retries=0)
    if framework == "langchain":
        from langchain.agents import create_agent
        agent = create_agent(llm, tools=[refund, reserve])
    elif framework == "langgraph":
        from langgraph.graph import START, MessagesState, StateGraph
        from langgraph.prebuilt import ToolNode, tools_condition

        bound = llm.bind_tools([refund, reserve])
        graph = StateGraph(MessagesState)
        graph.add_node("reason", lambda state: {"messages": [bound.invoke(state["messages"])]})
        graph.add_node("tools", ToolNode([refund, reserve]))
        graph.add_edge(START, "reason")
        graph.add_conditional_edges("reason", tools_condition)
        graph.add_edge("tools", "reason")
        agent = graph.compile()
    else:
        raise ValueError(framework)
    result = agent.invoke({"messages": [{"role": "user", "content": prompt}]},
                          {"recursion_limit": 8})
    return result["messages"][-1].content


if __name__ == "__main__":
    print(main(sys.argv[1]))
