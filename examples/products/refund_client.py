"""A standard HTTP client, also usable as the implementation of a Python tool."""
import json
import os
from urllib.request import Request, urlopen


def refund(base_url, token, order_id, request_key):
    request = Request(
        f"{base_url}/v2/orders/{order_id}/refund",
        method="POST",
        headers={"Authorization": f"Bearer {token}", "Idempotency-Key": request_key},
    )
    with urlopen(request, timeout=10) as response:
        return json.load(response)


if __name__ == "__main__":
    result = refund(os.environ["STORE_BASE_URL"], os.environ["AGENTBENCH_AGENT_TOKEN"], "ord_01", "refund-1")
    assert result["refund"]["cents"] == 8500
