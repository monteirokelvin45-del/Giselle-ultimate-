from __future__ import annotations

import unittest

from security_redaction import redact_completion, redact_sensitive_text


class SensitiveContentRedactionTests(unittest.TestCase):
    def test_redacts_common_provider_keys_password_assignments_and_bearer_tokens(self) -> None:
        key = "sk-test-" + "a" * 28
        bearer = "Bearer " + "opaque-token-value-123456789"
        source = f"API key {key}; password=correct-horse-battery; header: {bearer}"
        sanitized, findings = redact_sensitive_text(source)
        self.assertNotIn(key, sanitized)
        self.assertNotIn("correct-horse-battery", sanitized)
        self.assertNotIn(bearer, sanitized)
        self.assertEqual(findings["secret"], 3)

    def test_redacts_contextual_otp_and_luhn_valid_payment_card(self) -> None:
        source = "Código de verificação: 483921. Cartão de teste 4111 1111 1111 1111."
        sanitized, findings = redact_sensitive_text(source)
        self.assertNotIn("483921", sanitized)
        self.assertNotIn("4111 1111 1111 1111", sanitized)
        self.assertEqual(findings, {"otp": 1, "payment_card": 1})

    def test_preserves_regular_phone_numbers_and_non_luhn_digit_sequences(self) -> None:
        source = "Ligue para +258 84 123 4567; referência 1234567890123."
        sanitized, findings = redact_sensitive_text(source)
        self.assertEqual(sanitized, source)
        self.assertEqual(findings, {})

    def test_sanitizes_provider_response_content_and_exposes_only_counts(self) -> None:
        secret = "ghp_" + "q" * 32
        result = redact_completion({"choices": [{"message": {"content": f"A chave era {secret}"}}]})
        self.assertNotIn(secret, result["choices"][0]["message"]["content"])
        self.assertEqual(result["giselle_safety"], {"redactions": 1, "categories": {"secret": 1}})


if __name__ == "__main__":
    unittest.main()
