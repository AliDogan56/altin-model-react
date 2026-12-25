"""Çıktı denetimi (betik): metindeki sayılar girdi paketinde var mı, yasak terim geçiyor mu.

Zayıf modeller sayı uydurabilir ve piyasa jargonu kullanabilir; bu denetim reddeder ve düzeltme ister.
"""
from __future__ import annotations

import datetime as dt
import re

YASAK = ["ATR", "SMA", "EMA", "RSI", "MACD", "ADX", "VIX", "DXY", "Dow", "FOMC", "Fed", "TIPS", "COT", "GVZ", "PAXG", "LBMA"]
# Tam kelime: "Dowding" ya da "FedWatch" içindeki parça yakalanmaz; "Fed'in", "Fed." yakalanır (ölçüldü: "Dow" alt dizesi
# bir turda gereksiz düzeltme çağrısı yedi). GC=F ayrı: "=" kelime sınırı vermez.
YASAK_RX = re.compile(r"\b(" + "|".join(re.escape(y) for y in YASAK) + r")\b|GC=F")
SAYI_RX = re.compile(r"\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?")


def _to_float(s: str) -> float | None:
    try:
        return float(s.replace(".", "").replace(",", "."))
    except ValueError:
        return None


def girdi_sayilari(obj) -> set[float]:
    out: set[float] = set()
    if isinstance(obj, bool):
        return out
    if isinstance(obj, (int, float)):
        out.add(float(obj))
    elif isinstance(obj, str):
        for m in SAYI_RX.findall(obj):
            v = _to_float(m)
            if v is not None:
                out.add(v)
        for m in re.findall(r"\d+\.\d+", obj):  # İngilizce ondalık (4286.23)
            out.add(float(m))
    elif isinstance(obj, dict):
        for v in obj.values():
            out |= girdi_sayilari(v)
    elif isinstance(obj, (list, tuple)):
        for v in obj:
            out |= girdi_sayilari(v)
    return out


def _eslesir(v: float, havuz: set[float]) -> bool:
    if v <= 31 or 2020 <= v <= 2030 or v in (50, 52, 100, 200, 250):
        return True  # sayım, gün, saat, yıl, ortalama pencereleri
    for h in havuz:
        if h == 0:
            continue
        if abs(v - h) <= 0.06 or abs(v / h - 1) <= 0.006:  # yuvarlama payı
            return True
        if abs(v - round(h)) < 1e-9 or abs(v - round(h, 1)) < 1e-9:
            return True
    return False


def _tr(v: float) -> str:
    return f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _canli_gecer(metin: str, fiyat: float) -> bool:
    """Canlı fiyat metinde geçiyor mu: tam, bir ondalık ya da tam sayıya yuvarlanmış biçim (Türkçe ayraçlarla)."""
    adaylar = {_tr(fiyat), _tr(round(fiyat, 1)).rstrip("0").rstrip(","), f"{round(fiyat):,}".replace(",", ".")}
    return any(a and a in metin for a in adaylar)


AYLAR = ["ocak", "şubat", "mart", "nisan", "mayıs", "haziran", "temmuz", "ağustos", "eylül", "ekim", "kasım", "aralık"]
GUNLER = ["pazartesi", "salı", "çarşamba", "perşembe", "cuma", "cumartesi", "pazar"]
_AY, _GUN = "|".join(AYLAR), "|".join(GUNLER)
# "8 Ocak 2027 Perşembe", "8 Ocak Cuma günü" ve "Cuma, 8 Ocak" kalıpları.
TARIH_GUN_RX = re.compile(rf"\b(\d{{1,2}})\s+({_AY})(?:\s+(\d{{4}}))?,?\s+({_GUN})\b", re.IGNORECASE)
GUN_TARIH_RX = re.compile(rf"\b({_GUN})(?:\s+günü)?,?\s+(\d{{1,2}})\s+({_AY})(?:\s+(\d{{4}}))?\b", re.IGNORECASE)


ONCE_TARIH_RX = re.compile(rf"\d{{1,2}}\s+(?:{_AY})(?:\s+\d{{4}})?,?\s+$", re.IGNORECASE)


def _owned(m: re.Match) -> bool:
    """"7 Ocak Perşembe, 8 Ocak Cuma": buradaki Perşembe önceki tarihe aittir, sonrakine değil."""
    return bool(ONCE_TARIH_RX.search(m.string[:m.start()]))


def _tr_lower(text: str) -> str:
    return text.replace("İ", "i").replace("I", "ı").lower()


def _date_of(day: str, month: str, year: str | None, today: dt.date) -> dt.date | None:
    """Yıl yazılmamışsa bugüne en yakın gelecek tarih; geçersiz tarih None."""
    month_no = AYLAR.index(_tr_lower(month)) + 1
    try:
        if year:
            return dt.date(int(year), month_no, int(day))
        date = dt.date(today.year, month_no, int(day))
        return dt.date(today.year + 1, month_no, int(day)) if (today - date).days > 60 else date
    except ValueError:
        return None


def _today() -> dt.date:
    return (dt.datetime.now(dt.UTC) + dt.timedelta(hours=3)).date()


def repair_weekdays(metin: str, today: dt.date | None = None) -> tuple[str, int]:
    """Tarihin yanındaki yanlış gün adını takvimdeki doğrusuyla değiştirir; (metin, düzeltme sayısı). Gün adı takvimden
    kesin bilinir: modelden yeniden yazmasını istemek (bir tam çağrı) ya da turu düşürmek yerine kodla düzeltilir.
    Geçersiz tarihe dokunmaz; onu `weekday_problems` bildirir."""
    today, count = today or _today(), 0

    def fix(name: str, day: str, month: str, year: str | None) -> str:
        nonlocal count
        date = _date_of(day, month, year, today)
        if date is None or _tr_lower(name) == GUNLER[date.weekday()]:
            return name
        count += 1
        correct = GUNLER[date.weekday()]
        return correct.upper() if name.isupper() else correct.capitalize() if name[:1].isupper() else correct

    def date_first(m: re.Match) -> str:
        return m.group(0)[:m.start(4) - m.start(0)] + fix(m.group(4), m.group(1), m.group(2), m.group(3))

    def day_first(m: re.Match) -> str:
        if _owned(m):
            return m.group(0)
        return fix(m.group(1), m.group(2), m.group(3), m.group(4)) + m.group(0)[m.end(1) - m.start(0):]

    return GUN_TARIH_RX.sub(day_first, TARIH_GUN_RX.sub(date_first, metin)), count


def weekday_problems(metin: str, today: dt.date | None = None) -> list[str]:
    """Tarihin yanında yazılan gün adı takvimle uyuşmalı. Ölçüldü (25 Aralık 2026, canlı): metin "8 Ocak 2027 Perşembe"
    yazdı, o gün cuma; sayı denetimi gün adına bakmadığı için geçti. Hat önce `repair_weekdays` ile düzeltir; bu denetim
    onarılamayanı (geçersiz tarih) ve onarımın atlandığı yolu yakalar."""
    today = today or _today()
    found = [(m.group(1), m.group(2), m.group(3), m.group(4)) for m in TARIH_GUN_RX.finditer(metin)]
    found += [(m.group(2), m.group(3), m.group(4), m.group(1)) for m in GUN_TARIH_RX.finditer(metin) if not _owned(m)]
    wrong = []
    for day, month, year, name in found:
        date = _date_of(day, month, year, today)
        if date is None:
            wrong.append(f"{day} {month} geçerli bir tarih değil")
        elif _tr_lower(name) != GUNLER[date.weekday()]:
            wrong.append(f"{date.day} {AYLAR[date.month - 1].capitalize()} {date.year} {GUNLER[date.weekday()].capitalize()} günüdür, metinde {name} yazıyor")
    return ["tarih ile gün adı uyuşmuyor: " + "; ".join(sorted(set(wrong))) + "; gün adını düzelt ya da hiç yazma"] if wrong else []


def audit_text(metin: str, paket, live_price: float | None = None) -> list[str]:
    havuz = girdi_sayilari(paket)
    sorunlar = []
    yabanci = sorted({m for m in SAYI_RX.findall(metin) if (v := _to_float(m)) is not None and not _eslesir(v, havuz)})
    if yabanci:
        sorunlar.append("girdide olmayan sayılar: " + ", ".join(yabanci))
    yasak = sorted({m.group(0) for m in YASAK_RX.finditer(metin)})
    if yasak:
        sorunlar.append("yasak terimler: " + ", ".join(yasak))
    if live_price and yabanci == [] and SAYI_RX.search(metin) and not _canli_gecer(metin, live_price):
        sorunlar.append(f"şu anki fiyat metinde yok: canlı fiyat {_tr(live_price)} dolar girişte ve manşette geçmeli")
    if re.search(r"\b(bir|iki|üç|dört|beş|altı|yedi|sekiz|dokuz|on|yüz|bin)\s+nokta\s+", metin):
        sorunlar.append("sayılar sözcükle ve 'nokta' ile yazılmış; rakamla ve virgülle yazılmalı")
    return sorunlar + weekday_problems(metin)
