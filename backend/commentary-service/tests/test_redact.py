"""Gizli değerler hata metnine, deftere ve iş durumu ucuna girmez."""
import httpx
import pytest

from app.services import narration_service as ns
from app.services.redact import MASK, redact, redact_optional

SECRET = "TEST-anahtar-0123456789abcdef"


def test_redact_strips_query_key_bearer_and_headers():
    assert SECRET not in redact(f"429 for url 'https://x.test/v1/m:generateContent?key={SECRET}'")
    assert SECRET not in redact(f"https://x.test/a?alt=json&api_key={SECRET}&b=1")
    assert redact(f"https://x.test/a?alt=json&api_key={SECRET}&b=1").endswith("&b=1")
    assert SECRET not in redact(f"Authorization: Bearer {SECRET}")
    assert SECRET not in redact(f"{{'x-goog-api-key': '{SECRET}'}}")
    assert redact("TTS kotası (429): sınır doldu") == "TTS kotası (429): sınır doldu"
    assert redact_optional(None) is None


def test_redact_strips_env_secret_values_whatever_the_shape(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", SECRET)
    assert redact(f"sağlayıcı şunu yankıladı: {SECRET}!") == f"sağlayıcı şunu yankıladı: {MASK}!"


def test_tts_sends_key_in_header_and_error_carries_no_key(monkeypatch):
    seen = {}

    def fake_post(url, **kwargs):
        seen["url"], seen["kwargs"] = url, kwargs
        return httpx.Response(429, request=httpx.Request("POST", url, params=kwargs.get("params")), json={"error": "quota"})

    monkeypatch.setattr(ns.httpx, "post", fake_post)
    monkeypatch.setattr(ns.time, "sleep", lambda *_: None)
    with pytest.raises(ns.QuotaExhausted) as raised:
        ns.synthesize_pcm("merhaba", api_key=SECRET, model="m", voice="v", attempts=1)
    assert SECRET not in str(raised.value)
    assert "params" not in seen["kwargs"] and SECRET not in seen["url"]
    assert seen["kwargs"]["headers"]["x-goog-api-key"] == SECRET


def test_ledger_and_job_status_never_expose_a_key(tmp_path, monkeypatch):
    from app.services.commentary_job_service import CommentaryJobService

    leaked = f"kota: 429 for url 'https://x.test/m?key={SECRET}'"
    ns.append_ledger(tmp_path, "20261224T000000Z", False, 1.0, 0, leaked)
    assert SECRET not in (tmp_path / ns.NARRATION_LEDGER).read_text()
    job = CommentaryJobService()
    job.last_narration_error = job.last_error = job.last_commentator_error = leaked
    assert SECRET not in str(job.status())
