import asyncio
import json
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from pydantic import ValidationError

import server_core
from server_core import (
    ChatCompletionService,
    MiniAppRequest,
    MiniAppSpec,
    ProviderError,
    Settings,
)


VALID_APP = {
    "title": "Dividir viagem",
    "description": "Divide uma despesa entre pessoas.",
    "inputs": [
        {"id": "total", "label": "Total (MZN)", "initial_value": 0},
        {"id": "people", "label": "Pessoas", "initial_value": 1},
    ],
    "formula": {"operation": "per_person", "input_ids": ["total", "people"]},
    "result_label": "Por pessoa (MZN)",
}


class FakeProvider:
    def __init__(self, content):
        self.content = content
        self.payload = None

    async def create_completion(self, payload):
        self.payload = payload
        return {"choices": [{"message": {"content": self.content}}]}


class MiniAppSchemaTests(unittest.TestCase):
    def test_accepts_safe_numeric_spec(self):
        spec = MiniAppSpec.model_validate(VALID_APP)
        self.assertEqual(spec.formula.operation, "per_person")

    def test_rejects_unknown_formula_input_duplicate_ids_and_extra_code(self):
        invalid = dict(VALID_APP)
        invalid["formula"] = {"operation": "divide", "input_ids": ["total", "missing"]}
        with self.assertRaises(ValidationError):
            MiniAppSpec.model_validate(invalid)
        invalid = dict(VALID_APP)
        invalid["inputs"] = [VALID_APP["inputs"][0], VALID_APP["inputs"][0]]
        with self.assertRaises(ValidationError):
            MiniAppSpec.model_validate(invalid)
        invalid = {**VALID_APP, "html": "<script>alert(1)</script>"}
        with self.assertRaises(ValidationError):
            MiniAppSpec.model_validate(invalid)

    def test_prompt_must_be_bounded_and_nonempty(self):
        with self.assertRaises(ValidationError):
            MiniAppRequest(prompt="   ")
        with self.assertRaises(ValidationError):
            MiniAppRequest(prompt="a" * 701)

    def test_generator_parses_model_json_and_requests_no_code(self):
        provider = FakeProvider("```json\n" + json.dumps(VALID_APP) + "\n```")
        service = ChatCompletionService(provider, Settings())
        result = asyncio.run(service.generate_mini_app("Divida a conta da viagem por pessoa"))
        self.assertEqual(result["app"]["title"], "Dividir viagem")
        self.assertEqual(len(result["space_id"]), 32)
        self.assertIn("no code or HTML", provider.payload["messages"][0]["content"])

    def test_generation_route_returns_validated_space(self):
        with patch.dict(os.environ, {"BROWSER_API_TOKEN": "x" * 40}):
            with TestClient(server_core.app) as client:
                client.app.state.chat_service._provider = FakeProvider(json.dumps(VALID_APP))
                unauthorized = client.post(
                    "/api/v1/spaces/generate",
                    json={"prompt": "Crie uma divisão de despesas por pessoa"},
                )
                self.assertEqual(unauthorized.status_code, 401)
                response = client.post(
                    "/api/v1/spaces/generate",
                    headers={"Authorization": "Bearer " + "x" * 40},
                    json={"prompt": "Crie uma divisão de despesas por pessoa"},
                )
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["app"]["formula"]["operation"], "per_person")

    def test_generator_rejects_unsafe_or_malformed_model_output(self):
        provider = FakeProvider('{"title":"bad","html":"<script>doBadThing()</script>"}')
        service = ChatCompletionService(provider, Settings())
        with self.assertRaises(ProviderError):
            asyncio.run(service.generate_mini_app("make an app that runs arbitrary code"))


if __name__ == "__main__":
    unittest.main()
