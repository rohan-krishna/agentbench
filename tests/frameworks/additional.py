"""Additional SDK agents using the same two business tools and task as the baseline."""
import asyncio
import os
import sys

from agent import refund, reserve

model = os.environ["MODEL"]
url = os.environ["MODEL_URL"]
key = os.environ["MODEL_KEY"]
task = os.environ["TASK"]


def openai_agents():
    from agents import Agent, OpenAIChatCompletionsModel, Runner, function_tool, set_tracing_disabled
    from openai import AsyncOpenAI

    set_tracing_disabled(True)
    client = AsyncOpenAI(base_url=url, api_key=key, max_retries=0)
    agent = Agent(name="Store", model=OpenAIChatCompletionsModel(model=model, openai_client=client),
                  tools=[function_tool(refund), function_tool(reserve)])
    return Runner.run_sync(agent, task, max_turns=4).final_output


def agno():
    from agno.agent import Agent
    from agno.models.openai import OpenAIChat

    agent = Agent(model=OpenAIChat(id=model, base_url=url, api_key=key),
                  tools=[refund, reserve], telemetry=False)
    return agent.run(task).content


async def llamaindex():
    from llama_index.core.agent.workflow import FunctionAgent
    from llama_index.llms.openai import OpenAI

    llm = OpenAI(model=model, api_base=url, api_key=key, max_retries=0)
    agent = FunctionAgent(llm=llm, tools=[refund, reserve], streaming=False)
    result = await agent.run(user_msg=task)
    return result.response.content


def smolagents():
    from smolagents import OpenAIServerModel, ToolCallingAgent, tool

    @tool
    def refund_order(order_id: str) -> str:
        """Refund a single order.

        Args:
            order_id: Exact customer order identifier.
        """
        return refund(order_id)

    @tool
    def reserve_stock(quantity: int) -> str:
        """Reserve canvas totes.

        Args:
            quantity: Number of units requested.
        """
        return reserve(quantity)

    llm = OpenAIServerModel(model_id=model, api_key=key, api_base=url, client_kwargs={"max_retries": 0})
    agent = ToolCallingAgent(tools=[refund_order, reserve_stock], model=llm, max_steps=3, verbosity_level=-1)
    return agent.run(task)


if __name__ == "__main__":
    agents = {"openai-agents": openai_agents, "agno": agno, "llamaindex": lambda: asyncio.run(llamaindex()),
              "smolagents": smolagents}
    print(agents[sys.argv[1]]())
