"""Hangi bülten, ne zaman (saf). Saat değil olay tetikler; piyasa kapalıyken üretim yoktur.

Önceki kural (regeneration_policy) fiyat %0,5 oynayınca ya da 240 dakika dolunca aynı yedi bölümlü metni
yeniden yazdırıyordu. Ölçüldü (25 Aralık 2026, piyasa kapalı): fiyat %0,02 oynamışken azami yaş kuralı tam tur
attırdı ve "Neden düştü / yükseldi" bölümüne hareket olmayan bir gün için satış baskısı hikâyesi yazıldı.

Üç tür:
- bulten      sabah bülteni: günde bir, piyasa açıkken, Türkiye saatiyle `morning_hour`'dan sonraki ilk kontrol
- kapanis     gün sonu özeti: günde bir, piyasa açıkken, `evening_hour`'dan sonraki ilk kontrol (cuma: hafta özeti)
- guncelleme  kısa gün içi güncelleme: fiyat günün olağan dalgalanmasına göre belirgin oynadıysa, izlenen ilk
              direnç ya da destek geçildiyse ya da takvimdeki bir veri açıklandıysa; günde en çok `max_updates`
Zorla üretim (`force`) ve ilk üretim her zaman tam bültendir.
"""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from zoneinfo import ZoneInfo

BULTEN, GUNCELLEME, KAPANIS = "bulten", "guncelleme", "kapanis"
EDITION_LABELS = {BULTEN: "Sabah bülteni", GUNCELLEME: "Gün içi güncelleme", KAPANIS: "Gün sonu özeti"}
TR = dt.timezone(dt.timedelta(hours=3))
NEW_YORK = ZoneInfo("America/New_York")
EVENT_SETTLE_MINUTES = 15      # veri açıklandıktan sonra fiyatın ve başlıkların oturması için beklenen süre
_OPEN, _CLOSE = dt.time(18, 0), dt.time(17, 0)


@dataclass(frozen=True)
class EditionRules:
    move_pct: float = 0.5            # olağan dalgalanma bilinmiyorsa kullanılan sabit eşik (yüzde)
    range_multiple: float = 0.5      # eşik = günlük olağan dalgalanma (yüzde) × bu kat
    min_interval_minutes: int = 60   # iki güncelleme (ya da bülten ile güncelleme) arası
    morning_hour: int = 9            # Türkiye saati
    evening_hour: int = 22
    max_updates_per_day: int = 4


def market_open(now: dt.datetime, holidays: set[dt.date] | frozenset = frozenset()) -> bool:
    """Vadeli altın: New York saatiyle pazar 18:00 → cuma 17:00, her gün 17:00–18:00 ara. Tatil günü 18:00'e kadar,
    tatil arifesi 17:00'den sonra kapalı sayılır."""
    ny = now.astimezone(NEW_YORK)
    day, clock, weekday = ny.date(), ny.time(), ny.weekday()
    if day in holidays and clock < _OPEN:
        return False
    if (day + dt.timedelta(days=1)) in holidays and clock >= _CLOSE:
        return False
    if weekday == 5:
        return False
    if weekday == 6:
        return clock >= _OPEN
    if weekday == 4:
        return clock < _CLOSE
    return not (_CLOSE <= clock < _OPEN)


def _tr_date(iso: str | None) -> dt.date | None:
    if not iso:
        return None
    try:
        return dt.datetime.fromisoformat(iso).astimezone(TR).date()
    except ValueError:
        return None


def edition_state(recent: list[dict], now: dt.datetime) -> dict:
    """Saklanan sürümlerden (en yeni önce) karar durumu: son üretim, son bülten ve özet, bugünkü güncelleme sayısı,
    izlenen seviyeler. `edition` alanı olmayan eski sürümler bülten sayılır."""
    today = now.astimezone(TR).date()
    state = {"last_generation": None, "last_generation_price": None, "last_bulletin": None, "last_close": None, "updates_today": 0, "watch": {}}
    for i, item in enumerate(recent):
        edition = item.get("edition") or BULTEN
        stamp = item.get("generated_at")
        if i == 0:
            state.update(last_generation=stamp, last_generation_price=(item.get("live") or {}).get("price"), watch=item.get("watch") or {})
        if edition == BULTEN and state["last_bulletin"] is None:
            state["last_bulletin"] = stamp
        if edition == KAPANIS and state["last_close"] is None:
            state["last_close"] = stamp
        if edition == GUNCELLEME and _tr_date(stamp) == today:
            state["updates_today"] += 1
    return state


def _first(values) -> float | None:
    try:
        return float(values[0]) if values else None
    except (TypeError, ValueError, IndexError):
        return None


def _update_reason(state: dict, now: dt.datetime, price: float | None, rules: EditionRules, events: list[tuple[dt.datetime, str]]) -> str | None:
    last = dt.datetime.fromisoformat(state["last_generation"])
    for when, name in events:
        if last < when <= now - dt.timedelta(minutes=EVENT_SETTLE_MINUTES):
            return f"takvim: {name} açıklandı"
    last_price = state.get("last_generation_price")
    if price is None or not last_price:
        return None
    watch = state.get("watch") or {}
    resistance, support = _first(watch.get("direnc")), _first(watch.get("destek"))
    if resistance is not None and last_price < resistance <= price:
        return f"izlenen direnç geçildi ({resistance:.0f})"
    if support is not None and last_price > support >= price:
        return f"izlenen destek geçildi ({support:.0f})"
    usual = watch.get("atr_pct")
    threshold = float(usual) * rules.range_multiple if usual else rules.move_pct
    change = abs(price / last_price - 1) * 100
    if change >= threshold:
        basis = f"olağan dalgalanmanın {rules.range_multiple:g} katı" if usual else "sabit eşik"
        return f"fiyat %{change:.2f} oynadı (eşik %{threshold:.2f}, {basis})"
    return None


def decide(state: dict, now: dt.datetime, price: float | None, *, is_open: bool, rules: EditionRules = EditionRules(),
           events: list[tuple[dt.datetime, str]] | None = None, runs_today: int = 0, max_runs_per_day: int = 0) -> tuple[bool, str | None, str]:
    """Döndürür: (üret, tür, sebep)."""
    if state.get("force"):
        return True, BULTEN, "force"
    if max_runs_per_day and runs_today >= max_runs_per_day:
        return False, None, f"günlük metin sınırı doldu ({runs_today}/{max_runs_per_day})"
    if not state.get("last_generation"):
        return True, BULTEN, "first_generation"
    if not is_open:
        return False, None, "piyasa kapalı"
    local = now.astimezone(TR)
    today = local.date()
    if local.hour >= rules.evening_hour and _tr_date(state.get("last_close")) != today:
        return True, KAPANIS, "gün sonu özeti" if local.weekday() != 4 else "hafta sonu özeti"
    if rules.morning_hour <= local.hour < rules.evening_hour and _tr_date(state.get("last_bulletin")) != today:
        return True, BULTEN, "sabah bülteni"
    elapsed = (now - dt.datetime.fromisoformat(state["last_generation"])).total_seconds() / 60
    if elapsed < rules.min_interval_minutes:
        return False, None, f"asgari aralık dolmadı ({elapsed:.0f} < {rules.min_interval_minutes} dk)"
    if state.get("updates_today", 0) >= rules.max_updates_per_day:
        return False, None, f"günlük güncelleme sınırı doldu ({state['updates_today']}/{rules.max_updates_per_day})"
    why = _update_reason(state, now, price, rules, events or [])
    if why:
        return True, GUNCELLEME, why
    return False, None, f"güncelleme gerektiren olay yok; yaş {elapsed:.0f} dk"
