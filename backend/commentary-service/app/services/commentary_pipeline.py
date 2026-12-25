"""Ajan rolleri, araçsız: her rol betiklerin hazırladığı girdi paketini okur, tek LLM çağrısıyla çıktısını verir.

Rol istemleri app/prompts/<rol>.md gövdesinden gelir; araç gerektiren bölümler atılır, kurallar kalır.
Derin tur: calendar_news_scout → macro_analyst → chief_analyst → anchor → editor. Sığ tur: anchor → editor (son brifle).
Teknik analist rolü kaldırıldı (2026-12-25): paketi düzyazıya çeviriyordu, baş analist aynı paketi zaten okuyor;
gösterge sözlüğü artık baş analiste gider.
Metnin biçimi bülten türüne bağlıdır (`edition_policy`): sabah bülteni yedi bölüm, gün içi güncelleme üç kısa bölüm,
gün sonu özeti beş bölüm. Bölüm başlıklarını model değil kod seçer.
Paket ve şema anahtarları bilerek Türkçedir: model Türkçe yazar ve denetim aynı anahtarları okur;
dış API sözleşmesi (commentary_store) İngilizcedir.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import time

import pandas as pd

from ..config import settings
from ..market_constants import LATEST_DIR, MACRO_CSV, MARKET_CSV, PROMPTS_DIR
from . import market_inputs_service as market_inputs
from .llm_config import LlmSettings
from .llm_gateway import TokenUsage, ask, parse_json
from .output_audit import SAYI_RX, repair_weekdays, audit_text
from . import commentator_service, edition_memory, repetition
from .edition_policy import BULTEN, EDITION_LABELS, GUNCELLEME, KAPANIS

NO_TOOLS_NOTE = """

## Bu ortamda araç yok
Dosya, betik ve web yok; bütün girdi aşağıdaki pakettir.

## Sayı ve dil kuralları (betik denetler)
- Yalnız pakette geçen sayıları kullan; yuvarlayabilirsin (4295,09 → 4.295; 2,28 → 2,3). Pakette olmayan olasılık, oran,
  tarih ya da fiyat yazma.
- Sayılar rakamla ve Türkçe biçimde: "4.295 dolar", "yüzde 2,3"; sözcükle sayı yazma.
- Yasak kısaltmalar: ATR, SMA, EMA, RSI, MACD, ADX, VIX, DXY, Dow, FOMC, Fed, TIPS, COT, GVZ, PAXG, LBMA. Sade karşılık:
  "günlük olağan dalgalanma", "son 50 günün ortalaması", "trend gücü", "borsadaki korku ölçüsü" (yalnız VIX için),
  "dolar endeksi", "zirveler ve dipler", "Amerikan Merkez Bankası'nın faiz toplantısı", "reel faiz", "Londra resmi fiksi".
- Fiyatın altındaki seviye destek, üstündeki dirençtir; kırılan destek yukarıda tavan olur. Ters yazma.
- Reel faiz ve dolar yükselişi altın için aleyhtedir; düşüşü lehtedir.
- Yön iddiası yok; masa yön vermiyorsa bunu söyle. Rol tanımını metne kopyalama; "masa" de, "ben" deme.
- Saatler Türkiye saatiyle (paketteki `saat_turkiye`); UTC yazma.
- Faiz artışı olasılığı `faiz_beklentisi` bloğundan gelir; "vadeli işlem fiyatlarından türetilen olasılık" diye anılır.
- Bir blok "veri yok" diyorsa o konudan hiç söz etme. Verinin eksik olduğunu, bir takvimin boş olduğunu ya da bir şeyin
  hesaplanamadığını okuyucuya anlatma; okuyucu masanın iç işleyişini değil piyasayı okumaya geldi."""

# Baş analiste giden gösterge sözlüğü: model açıklama uydurmasın (ölçüldü: ADX "korku ölçüsü" diye anlatılmıştı).
SOZLUK = {
    "momentum.skor": "−100..+100; sıfır çevresi nötr, mutlak 40 üstü belirgin",
    "hizalanma": "günlük/haftalık/aylık momentum aynı yönde mi; karisik = yön belirsiz",
    "dow": "zirve ve diplerin sırası: yükseliş / düşüş / belirsiz",
    "sma50_pct, sma200_pct": "fiyatın 50 ve 200 günlük ortalamaya göre yüzde uzaklığı",
    "adx14": "trend gücü ölçüsü, yön söylemez; 25 altı zayıf, 40 üstü güçlü trend",
    "destek_cizgisi, direnc_cizgisi": "son diplerden / tepelerden geçen trend çizgisi; bugünkü değeri, temas sayısı, kırıldı mı",
    "kanal_250": "250 günlük regresyon kanalında konum (σ) ve uyum (r²); betimsel, sinyal değil",
    "seviyeler_canli": "canlı fiyata göre en yakın dirençler/destekler; kaynak_sayisi = kaç yöntem aynı yere işaret ediyor",
    "gecersizleme_spot": "hangi kapanış tezi bozar",
    "taban_koni_80": "ufuk başına yüzde 80 olasılık aralığı (p10–p90); tahmin değil, oynaklık ölçüsü",
    "basis": "vadeli fiyatın spota oranı; seviyeler spot eşdeğer",
}

TAKVIM_SCHEMA = {
    "type": "object",
    "properties": {
        "takvim": {"type": "array", "items": {"type": "object", "properties": {"tarih": {"type": "string"}, "saat_turkiye": {"type": "string"}, "olay": {"type": "string"}, "onem": {"type": "string"}}, "required": ["tarih", "saat_turkiye", "olay", "onem"], "additionalProperties": False}},
        "haberler": {"type": "array", "items": {"type": "object", "properties": {"baslik": {"type": "string"}, "kaynak": {"type": "string"}, "iddia": {"type": "string"}}, "required": ["baslik", "kaynak", "iddia"], "additionalProperties": False}},
        "surpriz": {"type": "string"}, "bugun_cumle": {"type": "string"},
    },
    "required": ["takvim", "haberler", "surpriz", "bugun_cumle"], "additionalProperties": False,
}

def sunum_schema(ids: list[str]) -> dict:
    return {
        "type": "object",
        "properties": {
            "baslik": {"type": "string"}, "manset": {"type": "string"}, "ozet": {"type": "string"},
            "bolumler": {"type": "array", "items": {"type": "object", "properties": {
                "id": {"type": "string", "enum": ids},
                "baslik": {"type": "string"}, "metin": {"type": "string"}}, "required": ["id", "baslik", "metin"], "additionalProperties": False}},
        },
        "required": ["baslik", "manset", "ozet", "bolumler"], "additionalProperties": False,
    }


MAKRO_SCHEMA = {
    "type": "object",
    "properties": {
        "piyasa_anlatisi": {"type": "object", "properties": {"ozet": {"type": "string"}, "masanin_gorusu": {"type": "string"}}, "required": ["ozet", "masanin_gorusu"], "additionalProperties": False},
        "suruculer": {"type": "array", "items": {"type": "object", "properties": {"surucu": {"type": "string"}, "altin_icin": {"type": "string", "enum": ["lehine", "aleyhine", "karisik"]}, "guc": {"type": "integer"}, "kanit": {"type": "string"}}, "required": ["surucu", "altin_icin", "guc", "kanit"], "additionalProperties": False}},
    },
    "required": ["piyasa_anlatisi", "suruculer"], "additionalProperties": False,
}
BRIF_SCHEMA = {
    "type": "object",
    "properties": {
        "baslik": {"type": "string"}, "tez": {"type": "string"},
        "yon": {"type": "string", "enum": ["yukselis", "dusus", "notr", "belirsiz"]},
        "guven": {"type": "string", "enum": ["dusuk", "orta", "yuksek"]},
        "ana_noktalar": {"type": "array", "items": {"type": "string"}},
        "riskler": {"type": "array", "items": {"type": "string"}},
        "celiskiler": {"type": "array", "items": {"type": "object", "properties": {"konu": {"type": "string"}, "taraflar": {"type": "string"}, "tercih": {"type": "string"}}, "required": ["konu", "taraflar", "tercih"], "additionalProperties": False}},
        "veri_uyarilari": {"type": "array", "items": {"type": "string"}},
        "takvim_one_cikan": {"type": "array", "items": {"type": "string"}},
        "bugun": {"type": "object", "properties": {"cumle": {"type": "string"}}, "required": ["cumle"], "additionalProperties": False},
        "piyasa_anlatisi": {"type": "object", "properties": {"ozet": {"type": "string"}, "altina_etkisi": {"type": "string"}, "masanin_gorusu": {"type": "string"}}, "required": ["ozet", "altina_etkisi", "masanin_gorusu"], "additionalProperties": False},
        "piyasa_sesleri": {"type": "string"},   # yorumcu gözcüsü kaydı varsa en fazla iki cümle, yoksa boş dize
    },
    "required": ["baslik", "tez", "yon", "guven", "ana_noktalar", "riskler", "celiskiler", "veri_uyarilari", "takvim_one_cikan", "bugun", "piyasa_anlatisi", "piyasa_sesleri"], "additionalProperties": False,
}



# Çalışma zamanı istemleri (app/prompts) yalnız modele gidecek bölümleri taşır; bu liste eski ajan biçimindeki
# dosyalar için emniyettir. "Çıktı"/"Çıktılar" bilerek yok: kural taşıyan bölümler modele ulaşmalı.
SKIPPED_SECTIONS = ("Girdiler", "Adımlar", "Durum", "Hedef arayüz", "Eşleme")


def role_prompt(role_name: str) -> str:
    """Rol gövdesi; araç ve dosya odaklı bölümler atılır, kurallar kalır."""
    md = (PROMPTS_DIR / f"{role_name}.md").read_text()
    md = re.sub(r"^---.*?---\s*", "", md, flags=re.S)
    parts = re.split(r"(?m)^(?=## )", md)
    kept = [x for x in parts if not any(x.startswith(f"## {b}") for b in SKIPPED_SECTIONS)]
    return "".join(kept).strip() + NO_TOOLS_NOTE


def _j(name: str):
    p = LATEST_DIR / name
    return json.loads(p.read_text()) if p.exists() else None


def _md(name: str) -> str | None:
    p = LATEST_DIR / name
    return p.read_text() if p.exists() else None


def macro_changes() -> dict:
    """Betikle: her FRED serisi için son değer ve 5/20 gözlemlik değişim; piyasa serileri için de."""
    out = {}
    if MACRO_CSV.exists():
        m = pd.read_csv(MACRO_CSV, parse_dates=["obs_date"])
        for sid, g in m.groupby("series"):
            v = g.sort_values("obs_date")["value"].dropna()
            if len(v) < 21:
                continue
            out[sid] = {"son": round(float(v.iloc[-1]), 3), "d5": round(float(v.iloc[-1] - v.iloc[-6]), 3), "d20": round(float(v.iloc[-1] - v.iloc[-21]), 3), "son_tarih": g.sort_values("obs_date")["obs_date"].iloc[-1].strftime("%Y-%m-%d")}
    if MARKET_CSV.exists():
        mk = pd.read_csv(MARKET_CSV, parse_dates=["date"])
        for col in mk.columns:
            if col == "date":
                continue
            v = mk[col].dropna()
            if len(v) < 21:
                continue
            out[col] = {"son": round(float(v.iloc[-1]), 3), "d5_pct": round(float(v.iloc[-1] / v.iloc[-6] - 1) * 100, 2), "d20_pct": round(float(v.iloc[-1] / v.iloc[-21] - 1) * 100, 2)}
    return out


KAYNAK_ADI = (("spot kotasyon", "spot altın"), ("PAXG", "spot izleyen seri"), ("GC=F", "vadeli altın"), ("LBMA", "Londra resmi fiksi"))


def plain_source(name: str | None) -> str | None:
    """Kaynak kodlarını sade karşılığa çevirir; yasak terim denetimi paketin kendisine takılmasın."""
    if not name:
        return name
    for code, plain in KAYNAK_ADI:
        if code.lower() in name.lower():
            return plain
    return name


def turkiye_saati(iso_utc: str | None) -> str | None:
    if not iso_utc:
        return None
    try:
        return dt.datetime.fromisoformat(iso_utc).astimezone(dt.timezone(dt.timedelta(hours=3))).strftime("%H:%M")
    except ValueError:
        return None


def base_package() -> dict:
    snap, lv, mom, trend, cone, fresh = (_j(n) for n in ("snapshot.json", "levels.json", "momentum.json", "trend.json", "base_cone.json", "freshness.json"))
    if not snap or not lv:
        raise RuntimeError("snapshot/levels yok: önce snapshot_service.build_snapshot çalışmalı")
    canli = lv.get("canli") or {}
    canli_snap = dict(snap.get("canli") or {})
    if canli_snap.get("kaynak"):
        canli_snap["kaynak"] = plain_source(canli_snap["kaynak"])
    slim = lambda xs: [{"spot_esdeger": x["spot_esdeger"], "kaynak_sayisi": x["kaynak_sayisi"], "uzaklik_pct": x.get("canli_uzaklik_pct", x.get("uzaklik_pct"))} for x in xs[:3]]  # noqa: E731
    tl = (trend or {}).get("trend_cizgileri") or {}
    cizgi = lambda ln: None if not ln else {"bugun_spot": ln.get("bugunku_deger_spot"), "temas": ln.get("temas"), "kirildi": ln.get("kirildi")}  # noqa: E731
    kanal = ((trend or {}).get("regresyon_kanali") or {}).get("250")
    return {
        "as_of": snap["as_of"], "simdi_utc": dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat(),
        "canli": canli_snap or None, "canli_zaman_utc": snap.get("canli_zaman_utc"), "saat_turkiye": turkiye_saati(snap.get("canli_zaman_utc")), "basis": snap.get("basis"),
        "resmi_fiks": snap.get("spot_lbma_pm"), "vadeli": snap["vadeli_gcf"],
        "seviyeler_canli": {k: slim(canli.get(k, [])) for k in ("direnc", "destek", "test_edilen", "bugun_gecilen")},
        "momentum": {k: {"skor": v["skor"], "etiket": v["etiket"], "son_bar": (mom or {}).get("son_bar", {}).get(k), "en_guclu": sorted(((n, c["skor"]) for n, c in v["bilesenler"].items() if c["skor"] is not None), key=lambda x: -abs(x[1]))[:1]} for k, v in (mom or {}).get("cerceveler", {}).items()},
        "hizalanma": ((mom or {}).get("hizalanma") or {}).get("durum"),
        "trend": {"dow": ((trend or {}).get("dow") or {}).get("durum"), "sma50_pct": ((trend or {}).get("ortalamalar") or {}).get("fiyat_sma50_pct"), "sma200_pct": ((trend or {}).get("ortalamalar") or {}).get("fiyat_sma200_pct"), "adx14": (trend or {}).get("adx14"),
                  "destek_cizgisi": cizgi(tl.get("destek")), "direnc_cizgisi": cizgi(tl.get("direnc")), "kanal_250": {"konum_sigma": kanal.get("konum_sigma"), "r2": kanal.get("r2")} if kanal else None,
                  "gecersizleme_spot": {k: (v or {}).get("fiyat_spot") for k, v in ((trend or {}).get("gecersizleme") or {}).items()}},
        "taban_koni_80": {k: {"p10": v["p10"], "p90": v["p90"]} for k, v in ((cone or {}).get("ufuklar") or {}).items()},
        "tazelik": {"spot_yas_gun": (((fresh or {}).get("fiyat") or {}).get("spot_lbma_pm") or {}).get("yas_gun") if snap.get("spot_lbma_pm") else None, "uyarilar": (fresh or {}).get("uyarilar")},
        "makro_son": snap.get("makro_son"),
    }


# Bülten türleri: (id, en az kelime, en çok kelime). `sesler` yalnız sabah bülteninde ve yalnız yorumcu kaydı varsa.
OPSIYONEL_BOLUM = "sesler"
# Kelime aralıkları modelin gerçekten yazdığı uzunluğa göre (2026-12-25): sekiz gerçek sürümde ortanca giris 35, neden 72,
# masa 47, seviyeler 43, buyuk_resim 39, takvim 27, kapanis 21. Eski alt sınırlar (neden 90, buyuk_resim 50…) her turda
# düzeltme çağrısı istiyor, model yine aynı uzunlukta yazıyordu: tur başına ~5,7 bin giriş token'ı boşa gidiyordu.
EDITION_SECTIONS = {
    BULTEN: [("giris", 30, 50), ("neden", 60, 90), ("masa", 40, 60), ("seviyeler", 35, 55), ("buyuk_resim", 35, 55), ("sesler", 25, 40), ("takvim", 25, 40), ("kapanis", 18, 30)],
    GUNCELLEME: [("degisim", 35, 55), ("seviyeler", 25, 45), ("masa", 20, 35)],
    KAPANIS: [("giris", 30, 50), ("neden", 45, 75), ("seviyeler", 30, 50), ("takvim", 25, 40), ("kapanis", 18, 30)],
}


def edition_order(edition: str) -> list[str]:
    return [i for i, _, _ in EDITION_SECTIONS[edition]]


def edition_ids(edition: str) -> list[str]:
    """Zorunlu bölümler (isteğe bağlı `sesler` hariç)."""
    return [i for i in edition_order(edition) if i != OPSIYONEL_BOLUM]


def edition_min(edition: str) -> dict[str, int]:
    return {i: lo for i, lo, _ in EDITION_SECTIONS[edition]}


BOLUM_IDS = edition_ids(BULTEN)
BOLUM_SIRA = edition_order(BULTEN)
# Bölüm alt sınırın %70'inin altında kalırsa düzeltme turu istenir; yani yalnız belirgin biçimde eksik bölüm için.
BOLUM_MIN = edition_min(BULTEN)
BUTCE_TOLERANS = 0.7
SUNUM_SCHEMA = sunum_schema(BOLUM_SIRA)
BOLUM_BASLIK = {"giris": "Bugün ne oldu", "neden": "Fiyatı ne belirliyor", "masa": "Masa nasıl okuyor", "seviyeler": "Hangi fiyatlar önemli", "buyuk_resim": "Büyük resim",
                "sesler": "Piyasa ne diyor", "takvim": "Önümüzde ne var", "kapanis": "Kapanış", "degisim": "Ne değişti"}
CALM_RANGE_MULTIPLE = 0.3   # hareket günün olağan dalgalanmasının bu katından küçükse gün "sakin"dir


CALM_MOVE_PCT = 0.2   # önceki kapanışa göre bundan küçük hareket yön sayılmaz


def day_mood(package: dict) -> str:
    """Günün hareketi: sakin | yukselis | dusus | belirsiz. Bölüm başlığını ve "neden" bölümünün ne anlatacağını belirler.
    Ölçüldü (25 Aralık 2026): fiyat %0,02 oynamışken sabit "Neden düştü / yükseldi" başlığı satış baskısı hikâyesi yazdırdı."""
    canli = package.get("canli") or {}
    multiple, pct = canli.get("hareket_atr_kati"), canli.get("onceki_kapanisa_gore_pct")
    # Yönü aynı serinin kendi kapanışına göre yüzde verir. Dalgalanma katı referans seriye göre ölçülür ve canlı fiyat vekil
    # seriden geldiğinde seriler arası farkı da taşır (ölçüldü: yüzde +0,02 iken kat −0,35, başlık "Neden düştü" çıktı);
    # bu yüzden yalnız yüzdeyle aynı yönü gösteriyorsa "sakin" eşiğinde kullanılır.
    if pct is None:
        if multiple is None:
            return "belirsiz"
        return "sakin" if abs(multiple) < CALM_RANGE_MULTIPLE else ("yukselis" if multiple > 0 else "dusus")
    if abs(pct) < CALM_MOVE_PCT:
        return "sakin"
    if multiple is not None and multiple * pct > 0 and abs(multiple) < CALM_RANGE_MULTIPLE:
        return "sakin"
    return "yukselis" if pct > 0 else "dusus"


def section_titles(edition: str, mood: str, week_close: bool = False) -> dict[str, str]:
    titles = dict(BOLUM_BASLIK)
    if edition == BULTEN:
        titles["neden"] = {"sakin": "Bugün neden sakin", "yukselis": "Neden yükseldi", "dusus": "Neden düştü"}.get(mood, "Fiyatı ne belirliyor")
    elif edition == GUNCELLEME:
        titles.update(seviyeler="Şimdi hangi fiyatlar önemli", masa="Masanın okuması")
    elif edition == KAPANIS:
        titles.update(giris="Hafta nasıl kapandı" if week_close else "Gün nasıl geçti", neden="Haftayı ne belirledi" if week_close else "Günü ne belirledi")
    return titles


def edition_label(edition: str, week_close: bool = False) -> str:
    return "Hafta sonu özeti" if edition == KAPANIS and week_close else EDITION_LABELS[edition]


def budget_problems(bolumler: list[dict], edition: str = BULTEN) -> list[str]:
    mins = edition_min(edition)
    kisa = [f"{b['id']} {len(str(b.get('metin', '')).split())} kelime (en az {mins[b['id']]})" for b in bolumler
            if b.get("id") in mins and len(str(b.get("metin", "")).split()) < mins[b["id"]] * BUTCE_TOLERANS]
    return [f"bölümler bütçenin çok altında: {', '.join(kisa)}; bütçeye uygun uzunlukta yeniden yaz"] if kisa else []


def section_problems(bolumler: list[dict], wants_sesler: bool) -> list[str]:
    """`sesler` bölümü yalnız brifte `piyasa_sesleri` doluysa yazılır; eksikse ya da fazlaysa düzeltme turu ister."""
    has = any(b.get("id") == OPSIYONEL_BOLUM for b in bolumler)
    if wants_sesler and not has:
        return ["brifte piyasa_sesleri dolu: 'sesler' (Piyasa ne diyor) bölümü eksik; buyuk_resim ile takvim arasına 25–40 kelimelik bu bölümü ekle"]
    if not wants_sesler and has:
        return ["yorumcu kaydı yokken 'sesler' bölümü yazılmış; bu bölümü kaldır ve yorumculardan söz etme"]
    return []


def _normalize_anchor_output(sj: dict, edition: str = BULTEN) -> dict:
    """Şema zorlaması olmayan sağlayıcılarda anahtar adları kayabilir; eş adları toparlar, eksikleri bildirir."""
    required, order = edition_ids(edition), edition_order(edition)
    out = {"baslik": str(sj.get("baslik") or sj.get("title") or ""), "manset": str(sj.get("manset") or sj.get("manşet") or sj.get("headline") or ""), "ozet": str(sj.get("ozet") or sj.get("özet") or sj.get("summary") or "")}
    ham = sj.get("bolumler") or sj.get("bölümler") or sj.get("sections") or []
    if isinstance(ham, dict):
        ham = [{"id": k, **(v if isinstance(v, dict) else {"metin": v})} for k, v in ham.items()]
    bol = []
    for i, b in enumerate(ham):
        if not isinstance(b, dict):
            b = {"metin": str(b)}
        bid = str(b.get("id") or (required[i] if i < len(required) else f"b{i}"))
        metin = b.get("metin") or b.get("icerik") or b.get("içerik") or b.get("text") or b.get("paragraf") or b.get("content") or ""
        bol.append({"id": bid, "baslik": str(b.get("baslik") or b.get("başlık") or b.get("title") or BOLUM_BASLIK.get(bid, bid)), "metin": str(metin)})
    ids = [b["id"] for b in bol]
    eksik = [b["id"] for b in bol if not b["metin"].strip()]
    eksik_zorunlu = [i for i in required if i not in ids]
    fazla = [i for i in ids if i not in order]
    if eksik or eksik_zorunlu or fazla or len(ids) != len(set(ids)):
        raise ValueError(f"bölüm yapısı hatalı: {len(bol)} bölüm, boş: {eksik}, eksik: {eksik_zorunlu}, tanımsız: {fazla}")
    out["bolumler"] = sorted(bol, key=lambda b: order.index(b["id"]))   # türün sabit sırası
    return out


def _int(v) -> int:
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def _save(name: str, text: str) -> None:
    (LATEST_DIR / name).write_text(text)


def _short_headlines(hs: list[dict], n: int = 8) -> list[dict]:
    return [{"baslik": h["baslik"][:140], "kaynak": h["kaynak"], "saat_turkiye": turkiye_saati(h.get("zaman_utc")) or h.get("zaman_utc")} for h in hs[:n]]


def prepare_inputs() -> dict:
    """Bir turun paylaşılan girdileri: paket (betik + piyasa girdileri) ve başlıklar. Planlayıcı da bunu okur."""
    package = base_package()
    package.update(market_inputs.collect_market_inputs())
    # Yorumcu gözcüsü ayrı döngüde tazeler; burada yalnız disk okunur (24 saatten eski özet masaya gitmez).
    return {"package": package, "headlines": market_inputs.fetch_headlines(),
            "commentators": commentator_service.for_desk(commentator_service.read_digest())}


def _memory_block(previous: list[dict] | None, package: dict, headlines: list) -> tuple[dict | None, dict | None]:
    """(önceki sürümün sayısız görünümü, son yazımdan bu yana fark)."""
    last = previous[0] if previous else None
    return edition_memory.previous_view(last), edition_memory.delta(last, package, headlines)


def run_chain(llm: LlmSettings, prepared: dict, usage: dict, log=print, previous: list[dict] | None = None) -> dict:
    """Derin tur: takvim/haber gözcüsü → makro analist → baş analist. Brifi döndürür ve diske yazar."""
    package, headlines = prepared["package"], prepared["headlines"]
    commentators = prepared.get("commentators") or []
    inputs = {k: package.get(k) for k in ("faiz_beklentisi", "enflasyon", "takvim", "pozisyon")}
    log(f"girdiler: faiz {(inputs['faiz_beklentisi'] or {}).get('toplanti_ayi_kontrati')}, pozisyon {(inputs['pozisyon'] or {}).get('net_uzun')}, takvim {len((inputs['takvim'] or {}).get('olaylar', []))} olay, haber {len(headlines)}")
    pause = lambda: time.sleep(llm.pause_seconds) if llm.pause_seconds else None  # noqa: E731

    # 1) Takvim ve haber gözcüsü → not-takvim.json (yapılandırılmış; baş analist küçük girdi okur)
    text, used, model = ask(llm, "calendar_news_scout", role_prompt("calendar_news_scout"), "Son 24 saatin haber başlıkları:\n" + json.dumps(_short_headlines(headlines, 10), ensure_ascii=False) + "\n\nResmi olay takvimi (betik):\n" + json.dumps(package["takvim"], ensure_ascii=False) + "\n\nCanlı fiyat bloğu:\n" + json.dumps({"canli": package["canli"], "saat_turkiye": package.get("saat_turkiye"), "resmi_fiks": package["resmi_fiks"]}, ensure_ascii=False) + "\n\nRol tanımındaki JSON'u döndür.", TAKVIM_SCHEMA)
    pause()
    takvim = parse_json(text)
    _save("not-takvim.json", json.dumps(takvim, ensure_ascii=False, indent=2))
    usage["calendar_news_scout"] = {**used.as_dict(), "model": model}; log(f"calendar ok {model}")

    # 2) Makro analist → makro-skor-karti.json
    macro = macro_changes()
    text, used, model = ask(llm, "macro_analyst", role_prompt("macro_analyst"), "Makro seriler (son değer, 5 ve 20 gözlemlik değişim; piyasa serileri yüzde):\n" + json.dumps(macro, ensure_ascii=False) + "\n\nFaiz beklentisi (vadeli işlemlerden, betik):\n" + json.dumps(package["faiz_beklentisi"], ensure_ascii=False) + "\n\nEnflasyon (betik):\n" + json.dumps(package["enflasyon"], ensure_ascii=False) + "\n\nPozisyon (betik):\n" + json.dumps(package["pozisyon"], ensure_ascii=False) + "\n\nTakvim (gözcü):\n" + json.dumps(takvim.get("takvim"), ensure_ascii=False) + "\n\nCanlı fiyat ve tazelik:\n" + json.dumps({"canli": package["canli"], "saat_turkiye": package.get("saat_turkiye"), "resmi_fiks": package["resmi_fiks"], "tazelik": package["tazelik"]}, ensure_ascii=False) + "\n\nHaber başlıkları (gözcü):\n" + json.dumps(takvim.get("haberler"), ensure_ascii=False) + "\n\nRol tanımındaki JSON'u döndür.", MAKRO_SCHEMA)
    pause()
    macro_card = parse_json(text); macro_card["as_of"] = package["as_of"]
    _save("makro-skor-karti.json", json.dumps(macro_card, ensure_ascii=False, indent=2))
    usage["macro_analyst"] = {**used.as_dict(), "model": model}; log(f"macro ok {model}")

    # 3) Baş analist → brif.json (paket + gösterge sözlüğü, takvim JSON, makro kart, hafıza)
    view, change = _memory_block(previous, package, headlines)
    memory_text = "veri yok" if not view else json.dumps({"onceki": {k: view[k] for k in ("tur", "yazildi_turkiye", "manset", "ozet")}, "o_zamandan_beri": change}, ensure_ascii=False)
    text, used, model = ask(llm, "chief_analyst", role_prompt("chief_analyst"), "Betik paketi:\n" + json.dumps({**package, "sozluk": SOZLUK}, ensure_ascii=False) + "\n\n--- takvim ve haber (JSON) ---\n" + json.dumps(takvim, ensure_ascii=False) + "\n\n--- makro skor kartı ---\n" + json.dumps({k: macro_card.get(k) for k in ("piyasa_anlatisi", "suruculer")}, ensure_ascii=False) + "\n\n--- yorumcular (gözcü; haber başlıklarından, son " + str(settings.commentator_window_hours) + " saat; adsız, sayısal hedefler bilerek verilmedi) ---\n" + (json.dumps({"ozet": commentator_service.desk_summary(commentators, len(commentator_service.load_commentators())), "kayitlar": commentators}, ensure_ascii=False) if commentators else "veri yok") + "\n\n--- masanın önceki yorumu (sayıları silinmiş; tekrar etmemek için) ve o zamandan beri ölçülen fark ---\n" + memory_text + "\n\nBrifi JSON olarak döndür (şemadaki alanlar; rol tanımındaki sınırlar). Şu an = canlı blok; seviyeler canlıya göre.", BRIF_SCHEMA)
    brief = parse_json(text); brief["as_of"] = package["as_of"]; brief["yazildi_utc"] = package.get("simdi_utc")
    _save("brif.json", json.dumps(brief, ensure_ascii=False, indent=2)); usage["chief_analyst"] = {**used.as_dict(), "model": model}; log(f"chief ok {model}")
    return brief


def run_full_pipeline(llm: LlmSettings, log=print, prepared: dict | None = None, edition: str = BULTEN, previous: list[dict] | None = None, week_close: bool = False) -> dict:
    usage: dict[str, dict] = {}
    prepared = prepared or prepare_inputs()
    brief = run_chain(llm, prepared, usage, log, previous)
    result = write_anchor_text(llm, prepared["package"], brief, prepared["headlines"], usage, log, commentators=prepared.get("commentators") or [],
                               edition=edition, previous=previous, week_close=week_close)
    result["run_mode"] = "full"
    return result


def _numbers(text: str) -> list[str]:
    return sorted(SAYI_RX.findall(text or ""))


def _flat(output: dict) -> str:
    return " ".join([str(output.get("baslik", "")), str(output.get("manset", "")), str(output.get("ozet", ""))] + [str(b.get("metin", "")) for b in (output.get("bolumler") or []) if isinstance(b, dict)])


EDITOR_MIN_KEEP = 0.85   # editör bir alanı bundan fazla kısaltırsa o alan geri alınır


def repair_dates(out: dict, log=print) -> dict:
    """Manşet, özet ve bölümlerde tarihin yanındaki yanlış gün adını takvimden düzeltir (bkz. `repair_weekdays`)."""
    fixed = 0
    for holder, key in [(out, "manset"), (out, "ozet")] + [(b, "metin") for b in out.get("bolumler") or [] if isinstance(b, dict)]:
        if isinstance(holder.get(key), str):
            holder[key], n = repair_weekdays(holder[key])
            fixed += n
    if fixed:
        log(f"gün adı takvimden düzeltildi: {fixed} yer")
    return out


def edit_text(llm: LlmSettings, output: dict, edition: str, checks, log=print) -> tuple[dict, dict | None, str]:
    """Editör turu: yazım, tekrar ve akış düzeltmesi. Editör sayıya dokunamaz: her alandaki sayılar önceki hâliyle
    birebir aynı değilse ya da metin denetimden geçmezse editörün çıktısı atılır ve anlatıcının metni yayımlanır.
    `checks(output) -> sorun listesi` anlatıcıya uygulanan denetimin aynısıdır. Döndürür: (metin, kullanım, not)."""
    if "editor" not in llm.roles:
        return output, None, "editör rolü tanımlı değil"
    ids = [b["id"] for b in output["bolumler"]]
    try:
        text, used, model = ask(llm, "editor", role_prompt("editor"), "Metin (JSON):\n" + json.dumps(output, ensure_ascii=False) + "\n\nAynı yapıda, aynı bölüm kimlikleriyle düzeltilmiş JSON'u döndür.", sunum_schema(ids))
    except Exception as error:  # noqa: BLE001 — editör isteğe bağlı; düşerse anlatıcının metni kalır
        return output, None, f"editör çağrısı başarısız: {str(error)[:120]}"
    usage = {**used.as_dict(), "model": model}
    try:
        edited = _normalize_anchor_output(parse_json(text), edition)
    except ValueError as error:
        return output, usage, f"editör çıktısı atıldı: {str(error)[:160]}"
    if [b["id"] for b in edited["bolumler"]] != ids:
        return output, usage, "editör çıktısı atıldı: bölümler değişmiş"
    # Alan bazında kabul: editörün sayısını değiştirdiği alan anlatıcının hâline geri döner, diğer alanlardaki düzeltmeler
    # kalır. Ölçüldü (25 Aralık 2026, canlı): tek alandaki sayı değişikliği bütün düzeltmeyi attırıyor, editör çağrısı boşa gidiyordu.
    edited = repair_dates(edited, log)
    reverted = 0
    def spoiled(before: str, after: str) -> bool:
        # Sayı değişmiş ya da metin belirgin biçimde kısalmış (editör özetleyici değil; zaten kısa bölümü daha da kısaltıyordu).
        return _numbers(before) != _numbers(after) or len(after.split()) < len(before.split()) * EDITOR_MIN_KEEP

    for key in ("manset", "ozet"):
        if spoiled(output[key], edited[key]):
            edited[key], reverted = output[key], reverted + 1
    for a, b in zip(output["bolumler"], edited["bolumler"]):
        if spoiled(a["metin"], b["metin"]):
            b["metin"], reverted = a["metin"], reverted + 1
    # Editör yalnız kendi getirdiği sorundan sorumludur: anlatıcının metninde zaten olan (ve yayına engel olmayan) bir
    # eksik, örneğin kısa bölüm, editörün düzeltmesini çöpe attırmaz.
    # Sorun metni kelime sayısı taşır; sayılar silinerek karşılaştırılır, yoksa aynı kısa bölüm "yeni sorun" görünür.
    kind = lambda problem: re.sub(r"\d+", "#", problem)  # noqa: E731
    before = {kind(p) for p in checks(output)}
    problems = [p for p in checks(edited) if kind(p) not in before]
    if problems:
        return output, usage, f"editör çıktısı atıldı: {'; '.join(problems)[:160]}"
    for a, b in zip(output["bolumler"], edited["bolumler"]):
        b["baslik"] = a["baslik"]
    edited["baslik"] = output["baslik"]
    log(f"editor ok {model}")
    if reverted and _flat(edited) == _flat(output):
        return output, usage, "editör çıktısı atıldı: sayılar değişmiş ya da metin kısalmış"
    note = "düzeltildi" if _flat(edited) != _flat(output) else "değişiklik yok"
    return edited, usage, note + (f" ({reverted} alan sayı değiştiği ya da kısaldığı için geri alındı)" if reverted else "")


def write_anchor_text(llm: LlmSettings, package: dict, brief: dict, headlines: list, usage: dict, log=print, commentators: list | None = None,
                      edition: str = BULTEN, previous: list[dict] | None = None, week_close: bool = False) -> dict:
    """Son alıcı metni, bülten türüne göre. Sayı/jargon/yapı denetiminden ve tekrar kapısından geçmezse tek düzeltme turu;
    düzeltmeden sonra sayı/jargon/yapı hâlâ bozuksa hata (eski sürüm yayında kalır), tekrar yalnız ölçülür. Sonra editör turu.
    `previous`: saklanan sürümler, en yeni önce; hafıza ve tekrar ölçüsü bunlardan gelir."""
    configured_names = [p["ad"] for p in commentator_service.load_commentators()]
    attribution = lambda metin: commentator_service.attribution_problems(metin, commentators or [], configured_names)  # noqa: E731
    # Yorumcu cümlesindeki sayı anlatıcıya gitmez ve denetim havuzuna girmez; aksi hâlde baş analistin
    # yorumcudan aktardığı hedef "girdideki sayı" sayılır ve metne sızardı.
    brief = {**brief, "piyasa_sesleri": commentator_service.strip_numbers(str(brief.get("piyasa_sesleri") or ""))}
    wants_sesler = edition == BULTEN and bool(brief["piyasa_sesleri"].strip())
    if not wants_sesler:
        brief["piyasa_sesleri"] = ""
    mood = day_mood(package)
    titles = section_titles(edition, mood, week_close)
    label = edition_label(edition, week_close)
    ids = [i for i in edition_order(edition) if i != OPSIYONEL_BOLUM or wants_sesler]
    schema = sunum_schema(ids)
    table = "\n".join(f"- {i}: \"{titles[i]}\", {lo}–{hi} kelime" for i, lo, hi in EDITION_SECTIONS[edition] if i in ids)
    view, change = _memory_block(previous, package, headlines)
    recent = (previous or [])[:settings.repeat_window]
    audit_package = {"brif": brief, "fark": change, "betik": {k: package.get(k) for k in ("canli", "canli_zaman_utc", "saat_turkiye", "resmi_fiks", "seviyeler_canli", "momentum", "hizalanma", "trend", "vadeli", "faiz_beklentisi", "enflasyon", "takvim", "pozisyon")}, "haberler": _short_headlines(headlines, 6)}
    brief_note = ""
    if brief.get("yazildi_utc") and package.get("simdi_utc"):
        try:
            age_min = int((dt.datetime.fromisoformat(package["simdi_utc"]) - dt.datetime.fromisoformat(brief["yazildi_utc"])).total_seconds() // 60)
            if age_min >= 20:
                brief_note = f" Brif {age_min} dakika önce yazıldı; içindeki fiyatlar eski olabilir, şu anki fiyat yalnız betik bloğundaki canli.fiyat."
        except ValueError:
            pass
    user = (f"Bülten türü: {label} ({edition}). Bölümler, bu sırayla ve bu kimliklerle:\n{table}\n"
            f"Günün durumu (betik): {json.dumps({'hareket': mood, 'hafta_kapanisi': week_close}, ensure_ascii=False)}\n\n"
            "Son yazımdan bu yana ölçülen fark (betik):\n" + (json.dumps(change, ensure_ascii=False) if change else "önceki yazım yok") +
            "\n\nMasanın önceki metni (sayıları silinmiş; yalnız tekrar etmemek için, buradan bilgi alma):\n" + (json.dumps(view, ensure_ascii=False) if view else "yok") +
            "\n\nBrif (masanın tezi):" + brief_note + "\n" + json.dumps(audit_package["brif"], ensure_ascii=False) + "\n\nBetik çıktıları:\n" + json.dumps(audit_package["betik"], ensure_ascii=False) +
            "\n\nHaber başlıkları:\n" + json.dumps(audit_package["haberler"], ensure_ascii=False) + "\n\nMetni JSON olarak yaz: baslik, manset, ozet, bolumler (yukarıdaki kimlikler; sayılar rakamla, manşet ve özet dahil).")
    live_price = (package.get("canli") or {}).get("fiyat")

    def tidy(out: dict) -> dict:
        # Brif yorumcu kaydı vermediyse anlatıcının yine de yazdığı 'sesler' bölümü dayanaksızdır: turu düşürmek yerine
        # bölüm atılır (şema zorlamayan sağlayıcı ve sahte sağlayıcı her bölümü üretir).
        if not wants_sesler and any(b["id"] == OPSIYONEL_BOLUM for b in out["bolumler"]):
            log("anchor: brif yorumcu kaydı vermedi, 'sesler' bölümü atıldı")
            out["bolumler"] = [b for b in out["bolumler"] if b["id"] != OPSIYONEL_BOLUM]
        for b in out["bolumler"]:
            b["baslik"] = titles.get(b["id"], b["baslik"])   # başlığı kod seçer; model "Neden düştü / yükseldi" gibi şablonu kopyalıyordu
        return repair_dates(out, log)

    def hard_checks(out: dict) -> list[str]:
        flat = _flat(out)
        return audit_text(flat, audit_package, live_price=live_price) + attribution(flat) + section_problems(out["bolumler"], wants_sesler)

    def as_item(out: dict) -> dict:
        return {"headline": out.get("manset", ""), "summary": out.get("ozet", ""), "sections": [{"id": b["id"], "text": b["metin"]} for b in out.get("bolumler") or [] if isinstance(b, dict)]}

    text, used, model = ask(llm, "anchor", role_prompt("anchor"), user, schema)
    _save("anchor-raw.txt", text)
    try:
        output = tidy(_normalize_anchor_output(parse_json(text), edition))
        problems = hard_checks(output) + budget_problems(output["bolumler"], edition) + repetition.repetition_problems(repetition.measure(as_item(output), recent), settings.repeat_max_ratio)
    except ValueError as error:
        output = parse_json(text)
        problems = [str(error) + " — her bölüm için 'id', 'baslik', 'metin' anahtarlarını kullan"] + audit_text(_flat(output), audit_package, live_price=live_price)
    total, corrected = used, False
    if problems:
        log(f"anchor denetim: {problems}; düzeltme isteniyor")
        text2, used2, _ = ask(llm, "anchor", role_prompt("anchor"), user + "\n\nÖNCEKİ DENEMENDE ŞU SORUNLAR VARDI, DÜZELTEREK YENİDEN YAZ:\n- " + "\n- ".join(problems) + "\n\nÖnceki metin:\n" + json.dumps(output, ensure_ascii=False), schema)
        _save("anchor-raw-2.txt", text2)
        output = tidy(_normalize_anchor_output(parse_json(text2), edition))
        total, corrected = used + used2, True
        problems = hard_checks(output)
        if problems:
            raise RuntimeError(f"anchor metni denetimi geçemedi: {problems}")
    usage["anchor"] = {**total.as_dict(), "model": model}; log(f"anchor ok {model}")

    output, editor_usage, editor_note = edit_text(llm, output, edition, hard_checks, log)
    if editor_usage:
        usage["editor"] = editor_usage
    log(f"editör: {editor_note}")

    metrics = repetition.measure(as_item(output), recent)
    quality = {"words": sum(len(b["metin"].split()) for b in output["bolumler"]), "repeat_ratio": metrics["repeat_ratio"], "same_openers": metrics["same_openers"],
               "compared_versions": len(recent), "corrected": corrected, "editor": editor_note}
    local_time = ""
    if package.get("canli_zaman_utc"):
        local_time = dt.datetime.fromisoformat(package["canli_zaman_utc"]).astimezone(dt.timezone(dt.timedelta(hours=3))).strftime("%H:%M")
    levels = package.get("seviyeler_canli") or {}
    watch = {"direnc": [x.get("spot_esdeger") for x in levels.get("direnc") or []], "destek": [x.get("spot_esdeger") for x in levels.get("destek") or []],
             "atr_pct": (package.get("vadeli") or {}).get("atr14_pct")}
    result = {"as_of": package["as_of"], "local_time": local_time, "edition": edition, "edition_label": label, "title": output["baslik"], "headline": output["manset"], "summary": output["ozet"],
              "sections": [{"id": b["id"], "title": b["baslik"], "text": b["metin"]} for b in output["bolumler"]], "usage": usage, "quality": quality, "watch": watch}
    _save("commentary.json", json.dumps(result, ensure_ascii=False, indent=2))
    _save("commentary.md", f"# {result['title']}\n\n**{result['headline']}**\n\n{result['summary']}\n\n" + "".join(f"## {s['title']}\n\n{s['text']}\n\n" for s in result["sections"]))
    return result


def run_fast_pipeline(llm: LlmSettings, log=print, prepared: dict | None = None, edition: str = BULTEN, previous: list[dict] | None = None, week_close: bool = False) -> dict:
    """Sığ tur: yalnız anlatıcı ve editör, son derin turun brifiyle."""
    prepared = prepared or prepare_inputs()
    package, headlines = prepared["package"], prepared["headlines"]
    brief = _j("brif.json") or {"tez": "Masanın son derin analizi yok; yalnız betik çıktılarıyla anlat, yön verme.", "yon": "belirsiz", "guven": "dusuk"}
    result = write_anchor_text(llm, package, brief, headlines, {}, log, commentators=prepared.get("commentators") or [], edition=edition, previous=previous, week_close=week_close)
    result["run_mode"] = "fast"
    return result
