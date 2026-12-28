"""Small, dependency-free redaction guard for content sent to model providers."""
from __future__ import annotations

import re
from typing import Any


_SECRET_PATTERNS = (
    re.compile(r"(?i)\b(?:sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16})\b"),
    re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{16,}"),
    re.compile(r"(?i)\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|password|passwd|secret)\s*[:=]\s*(['\"]?)([^\s,;'\"<>]{8,})"),
)
_OTP_PATTERN = re.compile(
    r"(?i)\b(?:otp|one[- ]time(?:\s+(?:code|password))?|verification(?:\s+code)?|security\s+code|código(?:\s+de)?\s+verificação|código\s+de\s+segurança|senha(?:\s+de\s+uso\s+único)?)\D{0,24}(\d{4,8})\b"
)
_CARD_PATTERN = re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)")


def _passes_luhn(value: str) -> bool:
    digits = [int(char) for char in value if char.isdigit()]
    if not 13 <= len(digits) <= 19:
        return False
    checksum = 0
    parity = len(digits) % 2
    for index, digit in enumerate(digits):
        if index % 2 == parity:
            digit *= 2
            if digit > 9:
                digit -= 9
        checksum += digit
    return checksum % 10 == 0


def redact_sensitive_text(text: str) -> tuple[str, dict[str, int]]:
    """Mask likely credentials, OTPs and Luhn-valid payment card numbers."""
    if not isinstance(text, str) or not text:
        return text, {}
    findings: dict[str, int] = {}

    def replace_secret(match: re.Match[str]) -> str:
        findings["secret"] = findings.get("secret", 0) + 1
        return "[REDACTED:SECRET]"

    for pattern in _SECRET_PATTERNS:
        text = pattern.sub(replace_secret, text)

    def replace_otp(match: re.Match[str]) -> str:
        findings["otp"] = findings.get("otp", 0) + 1
        number_start = match.start(1) - match.start()
        return match.group(0)[:number_start] + "[REDACTED:OTP]"

    text = _OTP_PATTERN.sub(replace_otp, text)

    def replace_card(match: re.Match[str]) -> str:
        if not _passes_luhn(match.group(0)):
            return match.group(0)
        findings["payment_card"] = findings.get("payment_card", 0) + 1
        return "[REDACTED:PAYMENT_CARD]"

    text = _CARD_PATTERN.sub(replace_card, text)
    return text, findings


def redact_completion(data: dict[str, Any]) -> dict[str, Any]:
    """Sanitize model text before returning it to any client/tool consumer."""
    if not isinstance(data, dict):
        return data
    total = 0
    categories: dict[str, int] = {}
    choices = data.get("choices")
    if isinstance(choices, list):
        for choice in choices:
            if not isinstance(choice, dict):
                continue
            message = choice.get("message")
            if not isinstance(message, dict) or not isinstance(message.get("content"), str):
                continue
            message["content"], findings = redact_sensitive_text(message["content"])
            for category, count in findings.items():
                categories[category] = categories.get(category, 0) + count
                total += count
    data["giselle_safety"] = {"redactions": total, "categories": categories}
    return data
