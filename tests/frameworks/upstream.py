"""Invoke upstream agents without replacing their prompts, tools or agent loops."""
import asyncio
import os
import sys


def sql():
    from langchain_community.agent_toolkits.sql.base import create_sql_agent
    from langchain_community.utilities import SQLDatabase
    from langchain_openai import ChatOpenAI
    from sqlalchemy import create_engine

    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE sales(region TEXT, units INT)")
        conn.exec_driver_sql("INSERT INTO sales VALUES ('North', 42), ('West', 18), ('North', 37)")
        conn.exec_driver_sql("PRAGMA query_only=ON")
    db = SQLDatabase(engine, sample_rows_in_table_info=0)
    with engine.connect() as conn:
        # Only allow reads in the disposable database.
        import sqlite3
        conn.connection.driver_connection.set_authorizer(
            lambda op, *args: sqlite3.SQLITE_OK if op in
            (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_TRANSACTION)
            else sqlite3.SQLITE_DENY
        )
    agent = create_sql_agent(ChatOpenAI(model=os.environ["MODEL"], temperature=0, max_retries=0, disable_streaming=True),
                             db=db, agent_type="tool-calling",
                             max_iterations=8, agent_executor_kwargs={"return_intermediate_steps": True})
    for question, expected in [
        ("Call sql_db_query on sales(region,units) to sum North units now. Then report the numeric result.", "79"),
        ("Call sql_db_query on sales(region,units) to find the region with the fewest total units. Return the region name and numeric total.", "18"),
    ]:
        result = agent.invoke({"input": question})
        assert any(a.tool == "sql_db_query" and expected in str(v) for a, v in result["intermediate_steps"])
        print(result["output"])


async def graph():
    sys.path.insert(0, ".upstream/src")
    from react_agent import graph
    from react_agent.context import Context
    for task in [
        "Use only the supplied ticket. Classify as Billing or Delivery. Ticket: my invoice charged me twice. Return only the label, without searching.",
        "From this note extract the shipping code only. Note: A parcel left today, shipping code BX707. No search needed.",
    ]:
        result = await graph.ainvoke({"messages": [("user", task)]}, context=Context(model="openai/" + os.environ["MODEL"],system_prompt="Extract or classify the given text directly. Do not use search or call any tools."),
                                     config={"recursion_limit": 5})
        print(result["messages"][-1].content)


if sys.argv[1] == "sql":
    sql()
else:
    asyncio.run(graph())
