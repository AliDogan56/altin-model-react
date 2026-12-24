import asyncio
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from xml.etree import ElementTree

import httpx
from curl_cffi import requests as browser_requests

log = logging.getLogger(__name__)

XAU_PRIMARY_URL = "https://xaus.com/api/v1/history"
# Yedek kaynak: birincil kaynak (xaus.com) 2026-08-31'de bir saatten uzun 503
# döndü ve uç tamamen cevapsız kaldı. Yahoo'nun altın vadeli serisi aynı
# alanları (tarih, kapanış, yüksek, düşük) ve aynı uzunlukta geçmişi veriyor.
# Vadeli fiyat spot'tan ~%0,6 farklı; girdilerin tamamı getiri/oran olduğu için
# model bundan etkilenmez, seri de tek kaynaktan geldiği için kendi içinde
# tutarlıdır (kaynak harmanlanmıyor).
XAU_FALLBACK_URL = ("https://query1.finance.yahoo.com/v8/finance/chart/GC=F"
                    "?range=5y&interval=1d")
# Gün içi seri: momentum ve kırılım gücü hesabının tek girdisi. Birincil kaynak
# yalnız günlük veriyor; 5 dakikalık mumlar **hacimle birlikte** yalnız burada.
# 5 günlük pencere, bir önceki seansın kapanışını ve gün içi oynaklık
# referansını da kapsar.
XAU_INTRADAY_URL = ("https://query1.finance.yahoo.com/v8/finance/chart/GC=F"
                    "?range=5d&interval=5m")
INTRADAY_SOURCE = "yahoo:GC=F"
# Gün içi yedek: vadeli akış ABD tatillerinde ve hafta sonu mum yayınlamıyor
# (ölçüldü 2026-09-07: son mum cuma 20:55 UTC, 58 saat boyunca yeni mum yok,
# oysa piyasa pazar gecesi açılmıştı). Spot izleyen seri 7/24 işlem görür ve
# spot seviyesindedir; momentum oransal hesaplandığı için seviye farkı sonucu
# değiştirmez. Kaynak harmanlanmaz: yedeğe düşülünce pencerenin tamamı oradan
# gelir ve yanıt `fallback`/`fallback_reason` ile bunu söyler.
XAU_INTRADAY_FALLBACK_URL = ("https://query1.finance.yahoo.com/v8/finance/chart/PAXG-USD"
                             "?range=5d&interval=5m")
INTRADAY_FALLBACK_SOURCE = "yahoo:PAXG-USD"
# Birincil akışın son mumu bundan eskiyse akış "susmuş" sayılır. 5 dakikalık
# mumda 60 dakika = 12 kayıp mum; normal seansta böyle bir boşluk olmaz.
INTRADAY_STALE_AFTER = timedelta(minutes=60)


# Canlı fiyat: gerçek spot kotasyonu (alış/satış). Ölçüldü 2026-12-24 08:00 UTC: iki bağımsız spot
# kaynağı birbirini 1 $ içinde doğruladı (3.657,06 / 3.656,29); spot × kur ÷ 31,1035 = 6.070,27 TL,
# Türkiye tablosundaki gram satışı 6.070,10 TL.
LIVE_XAU_URL = "https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD"
LIVE_USDTRY_URL = "https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/USD/TRY"
LIVE_SPOT_SOURCE = "swissquote"
LIVE_XAU_ALT_URL = "https://api.gold-api.com/price/XAU"
LIVE_SPOT_ALT_SOURCE = "gold-api"
# Kotasyon birkaç saniyede bir değişiyor; arayüz 10 sn'de bir sorar. 5 sn önbellek, kaç sekme açık
# olursa olsun kaynağa giden isteği dakikada 12 ile sınırlar.
LIVE_TTL_SECONDS = 5
# Bundan eski kotasyon "canlı" sayılmaz (piyasa kapalı ya da akış durmuş).
LIVE_STALE_AFTER = timedelta(minutes=5)
# Türkiye fiyat tablosu (gram, çeyrek, yarım, tam, ata; alış/satış, TL). Kaynak dakikada bir güncelliyor.
ZIYNET_URL = "https://finans.truncgil.com/v4/today.json"
ZIYNET_SOURCE = "truncgil"
ZIYNET_TTL_SECONDS = 30
ZIYNET_STALE_AFTER = timedelta(minutes=15)
ZIYNET_TZ = timezone(timedelta(hours=3))  # kaynak saati Türkiye saatiyle, dilimsiz yazıyor
# Kaynak anahtarı -> arayüzün ziynet kodu (`services/realtime/harem.ZIYNET`).
ZIYNET_CODES = {"GRA": "ALTIN", "YIA": "AYAR22", "CEYREKALTIN": "CEYREK_YENI", "YARIMALTIN": "YARIM_YENI",
                "TAMALTIN": "TEK_YENI", "ATAALTIN": "ATA_YENI"}
GRAMS_PER_TROY_OUNCE = 31.1035
# Gram fiyatı ons × kur'dan bu kadar saparsa tablo bozuktur. Yurt içi prim zaman zaman %5'i buldu;
# %10 yalnız çöp veriyi (sıfır, kaymış ondalık, bayat tablo) yakalar.
ZIYNET_MAX_DEVIATION = 0.10


def _live_quote(quote: dict, source: str, kind: str, *, now: datetime, digits: int = 2) -> dict:
    as_of: datetime = quote["as_of"]
    bid, ask = float(quote["bid"]), float(quote["ask"])
    return {"symbol": "XAUUSD" if digits == 2 else "USDTRY", "bid": round(bid, digits), "ask": round(ask, digits),
            "price": round((bid + ask) / 2, digits), "as_of": as_of.isoformat(), "source": source, "kind": kind,
            "age_seconds": max(0, int((now - as_of).total_seconds())), "stale": (now - as_of) > LIVE_STALE_AFTER}


def _positive(value) -> float:
    number = float(value)
    if not (number > 0) or number != number or number == float("inf"):
        raise ValueError(f"geçersiz fiyat: {value!r}")
    return number


def swissquote_to_quote(payload) -> dict:
    """Kotasyon listesinden en dar makaslı alış/satışı seçer.

    Gövde platform başına bir kayıt, her kayıtta birkaç makas profili taşır;
    hepsi aynı piyasayı farklı komisyonla gösterir. En dar makas ham piyasaya en
    yakın olandır.
    """
    best: tuple[float, float, float, int] | None = None
    for entry in payload if isinstance(payload, list) else []:
        for profile in entry.get("spreadProfilePrices") or []:
            bid, ask = _positive(profile["bid"]), _positive(profile["ask"])
            if ask < bid:
                continue
            if best is None or ask - bid < best[0]:
                best = (ask - bid, bid, ask, int(entry["ts"]))
    if best is None:
        raise ValueError("kotasyon gövdesinde kullanılabilir fiyat yok")
    return {"bid": best[1], "ask": best[2], "as_of": datetime.fromtimestamp(best[3] / 1000, timezone.utc)}


def goldapi_to_quote(payload) -> dict:
    """İkinci spot kaynağı tek fiyat verir; alış = satış."""
    price = _positive(payload["price"])
    as_of = datetime.fromisoformat(str(payload["updatedAt"]).replace("Z", "+00:00"))
    return {"bid": price, "ask": price, "as_of": as_of}


def truncgil_to_ziynet(payload, *, now: datetime) -> dict:
    """Türkiye fiyat tablosunu arayüzün ziynet kodlarına çevirir.

    Alışı ya da satışı pozitif sayı olmayan, satışı alışından düşük olan satır
    atlanır (kaynakta `ONS` 0/0, bazı kalemler `null` geliyor).
    """
    as_of = datetime.strptime(str(payload["Update_Date"]), "%Y-%m-%d %H:%M:%S").replace(tzinfo=ZIYNET_TZ)
    quotes: dict[str, dict] = {}
    for key, code in ZIYNET_CODES.items():
        row = payload.get(key)
        try:
            alis, satis = _positive(row["Buying"]), _positive(row["Selling"])
        except (ValueError, KeyError, TypeError):
            continue
        if satis >= alis:
            quotes[code] = {"alis": round(alis, 2), "satis": round(satis, 2)}
    out = {"quotes": quotes, "as_of": as_of.astimezone(timezone.utc).isoformat(), "source": ZIYNET_SOURCE,
           "stale": (now - as_of) > ZIYNET_STALE_AFTER}
    try:
        usd = payload["USD"]
        bid, ask = _positive(usd["Buying"]), _positive(usd["Selling"])
        out["usd_try"] = {"symbol": "USDTRY", "bid": round(bid, 4), "ask": round(ask, 4), "price": round((bid + ask) / 2, 4)}
    except (ValueError, KeyError, TypeError):
        pass
    return out


def _last_bar_time(bars: list[dict]) -> datetime:
    return datetime.fromisoformat(bars[-1]["t"])


def _intraday_payload(bars: list[dict], source: str, *, now: datetime, fallback: bool,
                      reason: str | None, primary_last: datetime | None) -> dict:
    age = None if primary_last is None else int((now - primary_last).total_seconds() // 60)
    return {"symbol": "XAUUSD", "interval": "5m", "source": source, "bars": bars, "count": len(bars),
            "fallback": fallback, "fallback_reason": reason,
            "primary_as_of": primary_last.isoformat() if primary_last is not None else None,
            "primary_age_minutes": age,
            "stale": (now - _last_bar_time(bars)) > INTRADAY_STALE_AFTER}


def yahoo_to_bars(payload: dict) -> list[dict]:
    """Yahoo gün içi yanıtını `t/o/h/l/c/v` mumlarına çevirir.

    Eksik mumlar (seans dışı boş kutular) atlanır. Hacim kaynakta bazen 0 ya da
    None gelir; alan korunur ve tüketiciye hacmin gerçekten var olup olmadığını
    ayırt etme imkânı bırakılır.
    """
    results = (payload.get("chart") or {}).get("result") or []
    if not results:
        raise httpx.RequestError("Gün içi altın kaynağı beklenen gövdeyi döndürmedi")
    result = results[0]
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    volumes = quote.get("volume") or []
    bars = []
    for index, stamp in enumerate(result.get("timestamp") or []):
        close = _at(quote.get("close"), index)
        high, low, opened = (_at(quote.get("high"), index), _at(quote.get("low"), index),
                             _at(quote.get("open"), index))
        if close is None or high is None or low is None:
            continue
        volume = _at(volumes, index)
        bars.append({
            "t": datetime.fromtimestamp(stamp, timezone.utc).isoformat(),
            "o": round(float(opened if opened is not None else close), 2),
            "h": round(float(high), 2), "l": round(float(low), 2),
            "c": round(float(close), 2),
            "v": int(volume) if volume else 0,
        })
    if not bars:
        raise httpx.RequestError("Gün içi altın kaynağında kullanılabilir mum yok")
    bars.sort(key=lambda bar: bar["t"])
    return bars


def _at(values, index):
    return values[index] if values and index < len(values) else None


def yahoo_to_points(payload: dict) -> dict:
    """Yahoo grafik yanıtını birincil kaynağın gövdesine çevirir.

    Eksik günler (tatil, yarım kayıt) atlanır; tüketiciler `points` içindeki
    her satırın dolu olduğunu varsayıyor.
    """
    results = (payload.get("chart") or {}).get("result") or []
    if not results:
        raise httpx.RequestError("Yedek altın kaynağı beklenen gövdeyi döndürmedi")
    result = results[0]
    stamps = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    points = []
    for stamp, close, high, low in zip(stamps, quote.get("close", []),
                                       quote.get("high", []), quote.get("low", [])):
        if close is None or high is None or low is None:
            continue
        day = datetime.fromtimestamp(stamp, timezone.utc).date().isoformat()
        points.append({"d": day, "c": round(float(close), 2),
                       "h": round(float(high), 2), "l": round(float(low), 2)})
    if not points:
        raise httpx.RequestError("Yedek altın kaynağında kullanılabilir gün yok")
    points.sort(key=lambda row: row["d"])
    return {"symbol": "XAUUSD", "interval": "daily", "currency": "USD", "unit": "ounce",
            "points": points, "count": len(points), "source": "yahoo:GC=F", "fallback": True}


class MarketDataService:
    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, object]] = {}
        self._last_ziynet: dict | None = None

    async def _get(self, key: str, url: str, ttl: int, *, as_text: bool = False):
        cached = self._cache.get(key)
        if cached and time.monotonic() - cached[0] < ttl:
            return cached[1]
        async with httpx.AsyncClient(timeout=20, follow_redirects=True, headers={"User-Agent": "GoldModelDashboard/1.1"}) as client:
            response = await client.get(url)
            response.raise_for_status()
            value = response.text if as_text else response.json()
        self._cache[key] = (time.monotonic(), value)
        return value

    async def xau_history(self) -> dict:
        """Birincil kaynak; erişilemezse yedek kaynağa düşer.

        Kaynak düştüğünde uç 502 veriyordu ve grafik tamamen boş kalıyordu.
        Yedek aynı gövdeyi döndürdüğü için tüketicilerde değişiklik gerekmiyor.
        """
        # ValueError da yedeğe düşürür: kaynak 200 ile HTML/boş gövde döndürünce
        # `response.json()` JSONDecodeError (⊂ ValueError) fırlatıyor, bu tuple
        # onu yakalamıyor ve uç 400 veriyordu — yedek hiç devreye girmiyordu.
        try:
            return await self._get("xau-history", XAU_PRIMARY_URL, 300)
        except (httpx.HTTPError, TimeoutError, ValueError) as error:
            log.warning("Birincil altın kaynağı erişilemedi (%s); yedeğe düşülüyor", error)
            return yahoo_to_points(await self._get("xau-fallback", XAU_FALLBACK_URL, 300))

    async def xau_intraday(self, *, now: datetime | None = None) -> dict:
        """5 dakikalık gün içi mumlar; momentum hesabının veri kaynağı.

        Önbellek 60 sn: mum aralığı 5 dakika olduğu için daha sık çekmek yeni
        bilgi getirmez, kaynağı gereksiz yorar.

        Birincil akış (vadeli) erişilemez ya da son mumu `INTRADAY_STALE_AFTER`'dan
        eskiyse spot izleyen yedek seriye bakılır ve **yalnız daha taze mum
        taşıyorsa** o kullanılır. Yedek de yoksa birincil olduğu gibi döner
        (`stale: true`); ikisi de yoksa birincilin hatası yükselir.
        """
        now = now or datetime.now(timezone.utc)
        primary_error: Exception | None = None
        bars: list[dict] | None = None
        try:
            bars = yahoo_to_bars(await self._get("xau-intraday", XAU_INTRADAY_URL, 60))
        except (httpx.HTTPError, TimeoutError, ValueError) as error:
            primary_error = error
        primary_last = _last_bar_time(bars) if bars else None
        if bars is not None and now - primary_last <= INTRADAY_STALE_AFTER:  # type: ignore[operator]
            return _intraday_payload(bars, INTRADAY_SOURCE, now=now, fallback=False, reason=None, primary_last=primary_last)

        reason = "primary_unavailable" if bars is None else "primary_stale"
        try:
            alt = yahoo_to_bars(await self._get("xau-intraday-fallback", XAU_INTRADAY_FALLBACK_URL, 60))
        except (httpx.HTTPError, TimeoutError, ValueError) as error:
            if bars is None:
                log.warning("Gün içi yedek kaynak da alınamadı (%s)", error)
                raise primary_error  # type: ignore[misc]
            log.warning("Vadeli gün içi akış %s dk sessiz, yedek kaynak alınamadı (%s); birincil olduğu gibi dönüyor",
                        int((now - primary_last).total_seconds() // 60), error)  # type: ignore[operator]
            return _intraday_payload(bars, INTRADAY_SOURCE, now=now, fallback=False, reason=None, primary_last=primary_last)
        if bars is not None and _last_bar_time(alt) <= primary_last:  # type: ignore[operator]
            return _intraday_payload(bars, INTRADAY_SOURCE, now=now, fallback=False, reason=None, primary_last=primary_last)
        log.warning("Gün içi akış yedeğe düştü (%s); son vadeli mum %s", reason, primary_last)
        return _intraday_payload(alt, INTRADAY_FALLBACK_SOURCE, now=now, fallback=True, reason=reason, primary_last=primary_last)

    async def _spot_quote(self, key: str, url: str, source: str, parse, *, now: datetime) -> dict | None:
        """Tek bir spot kaynağını okur; erişilemez ya da bozuksa `None`."""
        try:
            quote = parse(await self._get(key, url, LIVE_TTL_SECONDS))
        except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError) as error:
            log.warning("Canlı fiyat kaynağı okunamadı (%s): %s", source, error)
            return None
        return _live_quote(quote, source, "spot", now=now)

    async def xau_live(self, *, now: datetime | None = None) -> dict:
        """Anlık ons fiyatı (alış/satış): arayüzün canlı fiyat kaynağı.

        Tarayıcı canlı fiyatı üçüncü taraf bir soketten alıyordu; kaynak
        2026-12-24'te el sıkışmayı 403 ile reddetmeye başladı ve başlıktaki fiyat
        boş kaldı.

        Sıra: **gerçek spot** kotasyonu, ikinci bir spot kaynağı, ancak ikisi de
        hiç yanıt vermezse spot izleyen seri ve vadeli. İlk sürüm doğrudan spot
        izleyen seriyi kullanıyordu; aynı dakikada ölçüldü: spot 3.657,06 $, spot
        izleyen seri 3.633,46 $ (−%0,65), vadeli 3.663,28 $.

        Spot kaynağı yanıt veriyor ama fiyatı eskiyse (hafta sonu, tatil) **yine
        o döner**, `stale: true` ile: 7/24 işlem gören vekil seriye geçmek kapalı
        piyasada yanlış seviyeyi "canlı" diye göstermek olurdu.
        """
        now = now or datetime.now(timezone.utc)
        spot: list[dict] = []
        for key, url, source, parse in (("live-xau", LIVE_XAU_URL, LIVE_SPOT_SOURCE, swissquote_to_quote),
                                        ("live-xau-alt", LIVE_XAU_ALT_URL, LIVE_SPOT_ALT_SOURCE, goldapi_to_quote)):
            quote = await self._spot_quote(key, url, source, parse, now=now)
            if quote is None:
                continue
            if not quote["stale"]:
                return quote
            spot.append(quote)
        if spot:
            return max(spot, key=lambda item: item["as_of"])
        return await self._xau_live_proxy(now)

    async def _xau_live_proxy(self, now: datetime) -> dict:
        """Spot kaynaklarının hiçbiri yanıt vermezken: gün içi mumların son kapanışı.

        Önce spot izleyen seri, o yoksa ya da susmuşsa vadeli. Gün içi uçla aynı
        önbellek anahtarları kullanılır, kaynağa ek istek gitmez.
        """
        candidates = (("xau-intraday-fallback", XAU_INTRADAY_FALLBACK_URL, INTRADAY_FALLBACK_SOURCE, "spot_proxy"),
                      ("xau-intraday", XAU_INTRADAY_URL, INTRADAY_SOURCE, "futures"))
        found: list[tuple[datetime, dict, str, str]] = []
        first_error: Exception | None = None
        for key, url, source, kind in candidates:
            try:
                bars = yahoo_to_bars(await self._get(key, url, 60))
            except (httpx.HTTPError, TimeoutError, ValueError) as error:
                first_error = first_error or error
                continue
            last = _last_bar_time(bars)
            found.append((last, bars[-1], source, kind))
            if now - last <= INTRADAY_STALE_AFTER:
                break  # taze: sıradaki kaynağa bakmaya gerek yok
        if not found:
            raise first_error  # type: ignore[misc]
        # Hiçbiri taze değilse en yeni mumu taşıyan kazanır; eşitlikte sıra korunur.
        last, bar, source, kind = max(found, key=lambda item: item[0])
        quote = _live_quote({"bid": bar["c"], "ask": bar["c"], "as_of": last}, source, kind, now=now)
        quote["stale"] = (now - last) > INTRADAY_STALE_AFTER
        return quote

    async def usd_try_live(self, *, now: datetime | None = None) -> dict | None:
        """Anlık USD/TRY (alış/satış); kaynak yoksa `None` (uç yine yanıt verir)."""
        now = now or datetime.now(timezone.utc)
        try:
            quote = swissquote_to_quote(await self._get("live-usdtry", LIVE_USDTRY_URL, LIVE_TTL_SECONDS))
        except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError) as error:
            log.warning("Canlı kur kaynağı okunamadı: %s", error)
            return None
        return _live_quote(quote, LIVE_SPOT_SOURCE, "spot", now=now, digits=4)

    async def live_quotes(self, *, now: datetime | None = None) -> dict:
        """Başlık ve ziynet kartlarının tek yoklaması: ons, USD/TRY ve Türkiye fiyatları.

        Ons zorunludur (yoksa hata yükselir); kur ve ziynet yoksa alanları boş
        döner, arayüz o kartları boş bırakır. Ziynet fiyatları ons × kur ile
        çapraz sınanır: gram fiyatı hesaplanan değerden `ZIYNET_MAX_DEVIATION`'dan
        fazla sapıyorsa tablo bozuk sayılır ve hiç verilmez.
        """
        now = now or datetime.now(timezone.utc)
        ons = await self.xau_live(now=now)
        usd_try = await self.usd_try_live(now=now)
        ziynet: dict = {"quotes": {}, "as_of": None, "source": ZIYNET_SOURCE, "stale": True}
        try:
            payload = await self._get("live-ziynet", ZIYNET_URL, ZIYNET_TTL_SECONDS)
            ziynet = truncgil_to_ziynet(payload, now=now)
            self._last_ziynet = payload
        except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError) as error:
            # Kaynak dakika başında dosyayı yeniden yazarken yarım (ayrıştırılamayan) gövde
            # dönebiliyor (canlıda ölçüldü 2026-12-24: "Expecting ',' delimiter", sonraki istek
            # sağlam). Son sağlam tablo kullanılır; yaşı kendi damgasından hesaplanır, yani
            # 15 dakikayı geçerse yine `stale` olur.
            log.warning("Ziynet fiyat kaynağı okunamadı: %s", error)
            if self._last_ziynet is not None:
                ziynet = truncgil_to_ziynet(self._last_ziynet, now=now)
        if usd_try is None and ziynet.get("usd_try"):
            usd_try = {**ziynet["usd_try"], "as_of": ziynet["as_of"], "source": ZIYNET_SOURCE, "kind": "spot",
                       "stale": ziynet["stale"]}
        gram = ziynet["quotes"].get("ALTIN")
        if gram and usd_try and not ons["stale"] and not usd_try["stale"] and not ziynet["stale"]:
            expected = ons["price"] * usd_try["price"] / GRAMS_PER_TROY_OUNCE
            if abs(gram["satis"] / expected - 1) > ZIYNET_MAX_DEVIATION:
                log.warning("Ziynet tablosu atıldı: gram %.2f, ons × kur %.2f", gram["satis"], expected)
                ziynet = {**ziynet, "quotes": {}, "rejected": True}
        ziynet.pop("usd_try", None)
        return {"ons": ons, "usd_try": usd_try, "ziynet": ziynet}

    async def fred_series(self, series_id: str) -> str:
        safe_id = re.sub(r"[^A-Z0-9_]", "", series_id.upper())
        if not safe_id:
            raise ValueError("FRED seri kimliği gerekli")
        start = (datetime.now(timezone.utc) - timedelta(days=800)).date().isoformat()
        cached = self._cache.get(f"fred:{safe_id}")
        if cached and time.monotonic() - cached[0] < 900:
            return str(cached[1])
        url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={safe_id}&cosd={start}"
        try:
            response = await asyncio.to_thread(
                browser_requests.get, url, impersonate="chrome", timeout=30,
                headers={"User-Agent": "GoldModelDashboard/1.1"},
            )
            response.raise_for_status()
        except Exception as error:
            raise httpx.RequestError(f"FRED isteği başarısız: {error}") from error
        csv = response.text
        if not csv.startswith(f"observation_date,{safe_id}"):
            raise httpx.RequestError("FRED beklenen CSV içeriğini döndürmedi")
        self._cache[f"fred:{safe_id}"] = (time.monotonic(), csv)
        return csv

    async def news(self) -> dict:
        url = "https://news.google.com/rss/search?q=gold+Federal+Reserve+inflation+Treasury+yield&hl=en-US&gl=US&ceid=US:en"
        xml = await self._get("gold-news", url, 600, as_text=True)
        root = ElementTree.fromstring(xml)
        articles = []
        for item in root.findall(".//item")[:10]:
            source = item.find("source")
            articles.append({
                "title": item.findtext("title", ""),
                "url": item.findtext("link", ""),
                "source": source.text if source is not None and source.text else "",
                "published": item.findtext("pubDate", ""),
            })
        return {"articles": articles}


market_data_service = MarketDataService()
