"""Dışarı verilen ya da diske/günlüğe yazılan hata metinlerinden gizli değerleri ayıklar.

Sağlayıcı hataları istek adresini, bazen de başlıkları taşır; anahtar bir kez sorgu
dizesinde gittiği için herkese açık iş durumu ucunda göründü (2026-12-24)."""
from __future__ import annotations

import os
import re

MASK = "***"
_SECRET_ENV = re.compile(r"(KEY|TOKEN|SECRET|PASSWORD)", re.I)
_PATTERNS = (
    re.compile(r"(?i)([?&](?:key|api[_-]?key|token|access_token)=)[^&\s'\"<>)]+"),
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]{8,}"),
    re.compile(r"(?i)((?:x-goog-api-key|x-api-key|authorization)['\"]?\s*[:=]\s*['\"]?)[^\s'\",}]+"),
)


def _env_secrets() -> list[str]:
    return sorted((v for k, v in os.environ.items() if _SECRET_ENV.search(k) and len(v) >= 8), key=len, reverse=True)


def redact(value: object) -> str:
    text = str(value)
    for secret in _env_secrets():   # biçimi ne olursa olsun, ortamdaki gizli değerin kendisi
        text = text.replace(secret, MASK)
    for pattern in _PATTERNS:
        text = pattern.sub(lambda m: m.group(1) + MASK, text)
    return text


def redact_optional(value: object | None) -> str | None:
    return None if value is None else redact(value)
