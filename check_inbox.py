"""Live smoke test. Print counts only and leave unread threads alone."""

import asyncio
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def main():
    params = StdioServerParameters(
        command=sys.executable, args=[str(Path(__file__).with_name("messages_web.py"))]
    )
    async with stdio_client(params) as streams, ClientSession(*streams) as client:
        await client.initialize()
        tools = (await client.list_tools()).tools
        print([tool.name for tool in tools])
        result = await client.call_tool("list_conversations", {"limit": 100})
        if result.isError:
            raise RuntimeError("Inbox unavailable")
        threads = result.structuredContent["results"]
        print("Loaded threads:", len(threads))
        assert threads and all(row["id"] for row in threads)
        assert len({row["id"] for row in threads}) == len(threads)
        print("Nonempty previews:", sum(bool(row["preview"]) for row in threads))


if __name__ == "__main__":
    asyncio.run(main())
