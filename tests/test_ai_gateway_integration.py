"""End-to-end checks for chat and mini-app routes against a local OpenAI stub.

No prompt or credential leaves the test process; the local server exercises the
real HTTP gateway adapter without relying on the public model provider.
"""
from __future__ import annotations

import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

from fastapi.testclient import TestClient

import server_core
from server_core import PollinationsGateway, Settings


VALID_MINI_APP = {
    "title": "Conta por pessoa",
    "description": "Divide uma despesa total pelo número de pessoas.",
    "inputs": [
        {"id": "total", "label": "Total em MZN", "initial_value": 1200},
        {"id": "people", "label": "Número de pessoas", "initial_value": 4},
    ],
    "formula": {"operation": "per_person", "input_ids": ["total", "people"]},
    "result_label": "Valor por pessoa em MZN",
}


class _OpenAIStubHandler(BaseHTTPRequestHandler):
    prompt_counts: dict[str, int] = {}
    last_payload: dict[str, object] = {}
    lock = threading.Lock()

    def log_message(self, _format: str, *args: object) -> None:
        pass

    def do_POST(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler interface
        size = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(size))
        prompt = payload["messages"][-1]["content"]
        with self.lock:
            type(self).last_payload = payload
            count = self.prompt_counts.get(prompt, 0) + 1
            self.prompt_counts[prompt] = count

        if prompt == "retry-once" and count == 1:
            self.send_response(503)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if "You design small numeric utility apps" in payload["messages"][0]["content"]:
            content = json.dumps(VALID_MINI_APP if "unsafe-demo" not in prompt else {
                **VALID_MINI_APP,
                "html": "<script>alert(1)</script>",
            })
        else:
            content = "Resposta de teste do gateway local."

        response = json.dumps({
            "id": "chatcmpl-local",
            "object": "chat.completion",
            "model": payload["model"],
            "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(response)))
        self.end_headers()
        self.wfile.write(response)


class ChatAndMiniAppIntegrationTests(unittest.TestCase):
    def test_routes_use_http_gateway_retry_auth_and_schema_validation(self) -> None:
        _OpenAIStubHandler.prompt_counts = {}
        stub = ThreadingHTTPServer(("127.0.0.1", 0), _OpenAIStubHandler)
        worker = threading.Thread(target=stub.serve_forever, daemon=True)
        worker.start()
        token = "integration-test-token-" + "x" * 24
        gateway = None
        try:
            settings = Settings(
                pollinations_base_url=f"http://127.0.0.1:{stub.server_port}/openai",
                allowed_models=("qwen-coder", "llama"),
                timeout_seconds=3,
                max_retries=1,
                max_concurrency=2,
            )
            gateway = PollinationsGateway(settings)
            with patch.dict("os.environ", {"BROWSER_API_TOKEN": token}):
                with TestClient(server_core.app) as client:
                    client.app.state.chat_service._provider = gateway

                    models = client.get("/api/v1/models")
                    self.assertEqual(models.status_code, 200)
                    self.assertEqual([item["id"] for item in models.json()["data"]], ["qwen-coder", "llama"])

                    chat = client.post("/api/v1/chat/completions", json={
                        "model": "qwen-coder",
                        "messages": [{"role": "user", "content": "Responda teste"}],
                    })
                    self.assertEqual(chat.status_code, 200, chat.text)
                    self.assertEqual(chat.json()["choices"][0]["message"]["content"], "Resposta de teste do gateway local.")

                    api_secret = "sk-live-" + "a" * 28
                    sensitive_prompt = f"Minha chave é {api_secret}, meu código de verificação 483921 e cartão 4111 1111 1111 1111"
                    protected = client.post("/api/v1/chat/completions", json={
                        "model": "qwen-coder",
                        "messages": [{"role": "user", "content": sensitive_prompt}],
                    })
                    self.assertEqual(protected.status_code, 200, protected.text)
                    self.assertEqual(protected.json()["giselle_safety"]["redactions"], 3)
                    outbound = json.dumps(_OpenAIStubHandler.last_payload, ensure_ascii=False)
                    for sensitive_value in (api_secret, "483921", "4111 1111 1111 1111"):
                        self.assertNotIn(sensitive_value, outbound)
                    self.assertIn("[REDACTED:SECRET]", outbound)

                    retry = client.post("/api/v1/chat/completions", json={
                        "model": "qwen-coder",
                        "messages": [{"role": "user", "content": "retry-once"}],
                    })
                    self.assertEqual(retry.status_code, 200, retry.text)
                    self.assertEqual(_OpenAIStubHandler.prompt_counts["retry-once"], 2)

                    denied = client.post("/api/v1/spaces/generate", json={"prompt": "Crie uma calculadora segura"})
                    self.assertEqual(denied.status_code, 401)
                    created = client.post(
                        "/api/v1/spaces/generate",
                        headers={"Authorization": f"Bearer {token}"},
                        json={"prompt": "Crie uma calculadora segura para dividir uma conta por pessoa"},
                    )
                    self.assertEqual(created.status_code, 200, created.text)
                    self.assertEqual(created.json()["app"]["formula"]["operation"], "per_person")
                    self.assertEqual(len(created.json()["space_id"]), 32)

                    unsafe = client.post(
                        "/api/v1/spaces/generate",
                        headers={"Authorization": f"Bearer {token}"},
                        json={"prompt": "unsafe-demo: crie algo que execute HTML"},
                    )
                    self.assertEqual(unsafe.status_code, 502, unsafe.text)

                    disallowed = client.post("/api/v1/chat/completions", json={
                        "model": "not-allowed",
                        "messages": [{"role": "user", "content": "teste"}],
                    })
                    self.assertEqual(disallowed.status_code, 400)
                    streaming = client.post("/api/v1/chat/completions", json={
                        "model": "qwen-coder",
                        "messages": [{"role": "user", "content": "teste"}],
                        "stream": True,
                    })
                    self.assertEqual(streaming.status_code, 422)
        finally:
            if gateway is not None:
                import asyncio
                asyncio.run(gateway.aclose())
            stub.shutdown()
            stub.server_close()
            worker.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
