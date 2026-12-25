"""Sağlayıcıdan bağımsız LLM katmanı. Her sağlayıcı `complete(system, user, schema, max_tokens, model, extra) -> (metin, kullanım)` verir.

- anthropic: Anthropic SDK (isteğe bağlı bağımlılık, tembel içe aktarım); şema verilirse output_config ile garantili JSON.
- openai_compatible: POST {base_url}/chat/completions (Groq, Gemini OpenAI ucu, OpenRouter, Mistral, Cerebras, yerel Ollama).
  Şema verilirse istemde JSON istenir, yanıt `parse_json` ile ayıklanır; ücretsiz katman 429/503'te bekleyip yeniden dener.
- mock: test için örnek çıktı.
"""
from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass

import httpx

from .llm_config import LlmSettings, ProviderConfig, RoleConfig


@dataclass
class TokenUsage:
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    finish_reason: str | None = None  # sağlayıcının bitiş nedeni (stop / length / ...)

    def as_dict(self) -> dict:
        return {"input_tokens": self.input_tokens, "output_tokens": self.output_tokens, "cache_read_tokens": self.cache_read_tokens}

    def __add__(self, other: "TokenUsage") -> "TokenUsage":
        return TokenUsage(self.input_tokens + other.input_tokens, self.output_tokens + other.output_tokens,
                          self.cache_read_tokens + other.cache_read_tokens, other.finish_reason)


def parse_json(text: str) -> dict:
    stripped = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.S)
    try:
        return json.loads(stripped)
    except json.JSONDecodeError:
        start, end = stripped.find("{"), stripped.rfind("}")
        if start >= 0 and end > start:
            return json.loads(stripped[start:end + 1])
        raise


class Provider:
    def __init__(self, config: ProviderConfig):
        self.config = config

    def complete(self, system: str, user: str, schema: dict | None, max_tokens: int, model: str, extra: dict | None = None) -> tuple[str, TokenUsage]:
        raise NotImplementedError


class AnthropicProvider(Provider):
    def complete(self, system, user, schema, max_tokens, model, extra=None):
        import anthropic  # isteğe bağlı bağımlılık: yalnız bu sağlayıcı kullanılırsa gerekir

        client = anthropic.Anthropic(api_key=self.config.api_key)
        kwargs = {"output_config": {"format": {"type": "json_schema", "schema": schema}}} if schema else {}
        response = client.messages.create(
            model=model, max_tokens=max_tokens,
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": user}], **kwargs,
        )
        if response.stop_reason == "refusal":
            raise RuntimeError(f"model reddetti: {getattr(response, 'stop_details', None)}")
        text = "".join(block.text for block in response.content if block.type == "text")
        usage = response.usage
        return text, TokenUsage(usage.input_tokens, usage.output_tokens, getattr(usage, "cache_read_input_tokens", 0) or 0, response.stop_reason)


# Sağlayıcının şemayı kendisinin zorlaması (json_schema) istemden ~500–1.300 karakter şema metnini kaldırır ve onarım
# çağrılarını bitirir; desteklemeyen uç 400 verir, o zaman json_object + istemde şema (eski yol). Karar sağlayıcı
# başına hatırlanır ki her çağrıda bir 400 yenmesin.
_SCHEMA_MODE: dict[str, str] = {}


class OpenAICompatibleProvider(Provider):
    def _bodies(self, system, user, schema, max_tokens, model, extra):
        base = {"model": model, "max_tokens": max_tokens, "temperature": 0.3}
        base.update(self.config.extra or {}); base.update(extra or {})
        if not schema:
            return [(dict(base, messages=[{"role": "system", "content": system}, {"role": "user", "content": user}]), "none")]
        strict = dict(base, messages=[{"role": "system", "content": system + "\n\nYANIT BİÇİMİ: Yalnız geçerli JSON döndür; şema sağlayıcıya verildi."}, {"role": "user", "content": user}],
                      response_format={"type": "json_schema", "json_schema": {"name": "cikti", "schema": schema}})
        loose = dict(base, messages=[{"role": "system", "content": system + "\n\nYANIT BİÇİMİ: Yalnız geçerli JSON döndür, açıklama ve kod çiti ekleme. Şema:\n" + json.dumps(schema, ensure_ascii=False)}, {"role": "user", "content": user}],
                     response_format={"type": "json_object"})
        plain = dict(loose); plain.pop("response_format")
        order = {"json_schema": [(strict, "json_schema"), (loose, "json_object"), (plain, "plain")],
                 "json_object": [(loose, "json_object"), (plain, "plain")], "plain": [(plain, "plain")]}
        return order[_SCHEMA_MODE.get(self.config.name, "json_schema")]

    def complete(self, system, user, schema, max_tokens, model, extra=None):
        headers = {"Content-Type": "application/json"}
        if self.config.api_key:
            headers["Authorization"] = f"Bearer {self.config.api_key}"
        url = self.config.base_url.rstrip("/") + "/chat/completions"
        key = (self.config.name, model)
        if _QUOTA_UNTIL.get(key, 0) > time.time():
            raise RuntimeError(f"{self.config.name}/{model}: günlük kota dolu, {int((_QUOTA_UNTIL[key] - time.time()) // 60)} dk daha atlanıyor")
        bodies = self._bodies(system, user, schema, max_tokens, model, extra)
        with httpx.Client(timeout=180) as client:
            response = None
            body, mode = bodies[0]
            for attempt in range(4):  # ücretsiz katmanlar dakika/gün sınırında 429 döner: bekle, yeniden dene
                response = client.post(url, json=body, headers=headers)
                while response.status_code == 400 and schema and len(bodies) > 1:
                    bodies = bodies[1:]; body, mode = bodies[0]   # bu uç bu biçimi desteklemiyor: bir gevşek biçime in
                    _SCHEMA_MODE[self.config.name] = mode
                    response = client.post(url, json=body, headers=headers)
                if response.status_code == 429 and (long_wait := quota_wait_seconds(response.text, response.headers.get("retry-after"))):
                    _QUOTA_UNTIL[key] = time.time() + long_wait
                    raise RuntimeError(f"{self.config.name}/{model} 429: günlük kota dolu, {int(long_wait // 60)} dk sonra açılır")
                if response.status_code in (429, 503) and attempt < 3:
                    try:
                        wait = min(float(response.headers.get("retry-after", "0") or 0), 90)
                    except ValueError:
                        wait = 0
                    time.sleep(wait or (8 * (attempt + 1)))
                    continue
                break
            if response.status_code >= 400:
                raise RuntimeError(f"{self.config.name} {response.status_code}: {response.text[:300]}")
        payload = response.json()
        choice = payload["choices"][0]
        usage = payload.get("usage") or {}
        return (choice["message"].get("content") or ""), TokenUsage(int(usage.get("prompt_tokens", 0)), int(usage.get("completion_tokens", 0)), 0, choice.get("finish_reason"))


# Günlük kotası dolan (sağlayıcı, model) çiftleri: süreç içinde hatırlanır, süresi dolana kadar hiç istek atılmaz.
# Ölçüldü (25 Aralık 2026, canlı): ana modelin ücretsiz katmanı günde 20 istek; dolunca her çağrı dört kez deneyip
# 8+16+24 sn bekliyor, sonra yedeğe geçiyordu. Bir derin turda bu dört rol için yinelendi: model süresi 200–300 sn.
_QUOTA_UNTIL: dict[tuple[str, str], float] = {}
_RETRY_IN_RX = re.compile(r"retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?", re.IGNORECASE)
LONG_WAIT_SECONDS = 300      # bundan uzun bekleme isteyen 429 dakikalık değil günlük sınırdır: beklenmez, yedeğe geçilir
DEFAULT_QUOTA_COOLDOWN = 3600


def quota_wait_seconds(body: str, retry_after: str | None = None) -> float | None:
    """429 gövdesinden bekleme süresi: "Please retry in 16h2m16.5s" ya da `retry-after` başlığı. Günlük sınır deniyor ama
    süre verilmemişse bir saat. Kısa süreli (dakikalık) sınırda None: çağıran bekleyip yeniden dener."""
    seconds = 0.0
    match = _RETRY_IN_RX.search(body or "")
    if match and any(match.groups()):
        seconds = int(match.group(1) or 0) * 3600 + int(match.group(2) or 0) * 60 + float(match.group(3) or 0)
    try:
        seconds = max(seconds, float(retry_after or 0))
    except ValueError:
        pass
    if seconds > LONG_WAIT_SECONDS:
        return seconds
    if re.search(r"per day|daily|günlük", body or "", re.IGNORECASE):
        return max(seconds, DEFAULT_QUOTA_COOLDOWN)
    return None


def quota_status(now: float | None = None) -> dict[str, int]:
    """Günlük kotası dolu görünen modeller ve kalan dakika (`/v1/commentary/job`)."""
    now = now or time.time()
    return {f"{provider}/{model}": int((until - now) // 60) for (provider, model), until in _QUOTA_UNTIL.items() if until > now}


class MockProvider(Provider):
    def complete(self, system, user, schema, max_tokens, model, extra=None):
        if not schema:
            return "# Örnek not\n\nMock sağlayıcı çıktısı.", TokenUsage(len(system + user) // 4, 50, 0, "stop")
        out = {}
        for key, spec in schema.get("properties", {}).items():
            if spec.get("type") == "array":
                item = spec.get("items", {})
                if item.get("type") == "object":
                    ids = item.get("properties", {}).get("id", {}).get("enum") or ["a"]
                    out[key] = [{kk: (i if kk == "id" else f"örnek {kk} ({i})") for kk in item.get("properties", {})} for i in ids]
                else:
                    out[key] = ["örnek"]
            elif spec.get("type") == "object":
                out[key] = {kk: f"örnek {kk}" for kk in spec.get("properties", {})}
            elif spec.get("type") in ("number", "integer"):
                out[key] = 0
            else:
                out[key] = f"örnek {key}"
        return json.dumps(out, ensure_ascii=False), TokenUsage(len(system + user) // 4, 200, 0, "stop")


PROVIDER_CLASSES = {"anthropic": AnthropicProvider, "openai_compatible": OpenAICompatibleProvider, "mock": MockProvider}


def ask(llm: LlmSettings, role_name: str, system: str, user: str, schema: dict | None = None) -> tuple[str, TokenUsage, str]:
    """Rolün sağlayıcı zincirini sırayla dener; kısa/yarım yanıtı bir kez yineler, bozuk JSON'a bir onarım çağrısı yapar.
    Döndürür: (metin, kullanım, "sağlayıcı/model")."""
    role: RoleConfig = llm.roles[role_name]
    errors = []
    for provider_name, model in role.chain():
        provider = PROVIDER_CLASSES[llm.providers[provider_name].kind](llm.providers[provider_name])
        role_extra = role.extra if provider_name == role.provider else {}
        try:
            text, usage = provider.complete(system, user, schema, role.max_tokens, model, role_extra)
            break
        except Exception as error:  # noqa: BLE001
            errors.append(f"{provider_name}/{model}: {str(error)[:120]}")
    else:
        raise RuntimeError(f"{role_name}: bütün sağlayıcılar başarısız → " + " | ".join(errors))
    if not schema and (len(text.split()) < 80 or usage.finish_reason not in (None, "stop", "end_turn")):
        text2, usage2 = provider.complete(system, user, None, role.max_tokens, model, role_extra)  # ücretsiz katmanda yarım yanıt görülür
        if len(text2.split()) > len(text.split()):
            text = text2
        usage = usage + usage2
    if schema:
        try:
            parse_json(text)
        except (json.JSONDecodeError, ValueError):
            repair_system = ("Sana bozuk bir JSON metni verilecek. Yalnız geçerli, şemaya uyan JSON döndür; içeriği koru, kaçmış tırnak ve satır "
                             "sonlarını düzelt, açıklama ekleme. Şema: " + json.dumps(schema, ensure_ascii=False))
            text2, usage2 = provider.complete(repair_system, "Bozuk JSON:\n" + text[: role.max_tokens * 4], schema, role.max_tokens, model, role_extra)
            usage = usage + usage2
            parse_json(text2)  # hâlâ bozuksa hata yükselsin
            text = text2
    return text, usage, f"{provider_name}/{model}"
