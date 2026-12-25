"""Masanın hafızası (saf): önceki sürümün ne dediği ve o zamandan beri neyin değiştiği.

Anlatıcı her turu sıfırdan yazıyordu; neyi daha önce söylediğini bilmediği için aynı açılışları ve aynı hikâyeyi
tekrar ediyordu. Bu modül iki şey hazırlar:
- `previous_view`: önceki sürümün manşeti, özeti ve bölüm açılışları, **sayıları silinmiş** hâlde. Sayılar bilerek
  yok: eski fiyat "şu an" diye kopyalanmasın ve denetim havuzuna girmesin.
- `delta`: son yazımdan bu yana betiğin ölçtüğü fark (fiyat, geçilen seviyeler, yeni başlıklar). Sayıları ölçümdür,
  denetim havuzuna girer.
"""
from __future__ import annotations

import datetime as dt
import re

TR = dt.timezone(dt.timedelta(hours=3))
_NUMBER_RX = re.compile(r"\d[\d.,]*")
_SENTENCE_RX = re.compile(r"(?<=[.!?…])\s+")


def first_sentence(text: str) -> str:
    return _SENTENCE_RX.split((text or "").strip(), maxsplit=1)[0].strip()


def _no_numbers(text: str) -> str:
    return re.sub(r"\s{2,}", " ", _NUMBER_RX.sub("…", text or "")).strip()


def _clock(iso: str | None) -> str | None:
    try:
        return dt.datetime.fromisoformat(iso).astimezone(TR).strftime("%H:%M") if iso else None
    except ValueError:
        return None


def previous_view(item: dict | None) -> dict | None:
    if not item:
        return None
    return {"tur": item.get("edition_label") or "Önceki yorum", "yazildi_turkiye": _clock(item.get("generated_at")),
            "manset": _no_numbers(item.get("headline", "")), "ozet": _no_numbers(item.get("summary", "")),
            "bolum_acilislari": {s["id"]: _no_numbers(first_sentence(s.get("text", ""))) for s in item.get("sections") or []}}


def crossed_levels(watch: dict, price: float | None) -> list[dict]:
    """Önceki yazımda fiyatın üstünde duran dirençlerden aşılanlar ve altında duran desteklerden kırılanlar."""
    if price is None:
        return []
    out = [{"seviye": level, "ne_oldu": "direnç yukarı geçildi"} for level in watch.get("direnc") or [] if level is not None and price >= level]
    out += [{"seviye": level, "ne_oldu": "destek aşağı kırıldı"} for level in watch.get("destek") or [] if level is not None and price <= level]
    return out


def delta(previous: dict | None, package: dict, headlines: list[dict], now: dt.datetime | None = None) -> dict | None:
    """Son yazımdan bu yana ne değişti; önceki sürüm yoksa None."""
    if not previous or not previous.get("generated_at"):
        return None
    now = now or dt.datetime.now(dt.UTC)
    try:
        written = dt.datetime.fromisoformat(previous["generated_at"])
    except ValueError:
        return None
    price = (package.get("canli") or {}).get("fiyat")
    old_price = (previous.get("live") or {}).get("price")
    out = {"onceki_yazim_saati_turkiye": _clock(previous["generated_at"]), "gecen_dakika": int((now - written).total_seconds() // 60),
           "onceki_fiyat": old_price, "simdiki_fiyat": price}
    if price and old_price:
        out["degisim_pct"] = round((price / old_price - 1) * 100, 2)
        out["degisim_dolar"] = round(price - old_price, 2)
        out["yon"] = "yükseldi" if price > old_price else ("geriledi" if price < old_price else "değişmedi")
    out["gecilen_seviyeler"] = crossed_levels(previous.get("watch") or {}, price)
    fresh = []
    for h in headlines:
        try:
            if dt.datetime.fromisoformat(h.get("zaman_utc", "")) > written:
                fresh.append({"baslik": (h.get("baslik") or "")[:140], "kaynak": h.get("kaynak", "")})
        except ValueError:
            continue
    out["yeni_basliklar"] = fresh[:5]
    return out
