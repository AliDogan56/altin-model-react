"""Canlı fiyat ucu: ons (gerçek spot), USD/TRY ve Türkiye altın fiyatları.

Ölçüldü (2026-12-24): tarayıcının bağlandığı üçüncü taraf soket el sıkışmayı 403
ile reddediyor. İlk yedek spot izleyen seriydi ve aynı dakikada gerçek spotun
%0,65 altında çıktı; kaynak gerçek spot kotasyonuna çevrildi.
"""
import asyncio
from datetime import timedelta

import httpx
import pytest

from app.services import market_data_service as mds
from tests.test_intraday_fallback import NOW, servis, yahoo


def sq(bid: float, ask: float, age: timedelta = timedelta(seconds=6)) -> list:
    ts = int((NOW - age).timestamp() * 1000)
    return [{"topo": {"platform": "A"}, "ts": ts, "spreadProfilePrices": [
        {"spreadProfile": "premium", "bid": bid - 0.08, "ask": ask + 0.08},
        {"spreadProfile": "elite", "bid": bid, "ask": ask}]}]


def goldapi(price: float, age: timedelta = timedelta(seconds=20)) -> dict:
    return {"price": price, "symbol": "XAU", "updatedAt": (NOW - age).strftime("%Y-%m-%dT%H:%M:%SZ")}


def tablo(gram: float = 6070.1, age: timedelta = timedelta(seconds=30)) -> dict:
    stamp = (NOW - age).astimezone(mds.ZIYNET_TZ).strftime("%Y-%m-%d %H:%M:%S")
    return {"Update_Date": stamp, "USD": {"Buying": 51.6269, "Selling": 51.6291},
            "GRA": {"Buying": gram - 0.9, "Selling": gram}, "YIA": {"Buying": 5563.88, "Selling": 5755.82},
            "CEYREKALTIN": {"Buying": 9951, "Selling": 10051}, "YARIMALTIN": {"Buying": 19737, "Selling": 20090},
            "TAMALTIN": {"Buying": 39512, "Selling": 40033}, "ATAALTIN": {"Buying": 40827, "Selling": 41090},
            "ONS": {"Buying": 0, "Selling": 0}, "BRENT": {"Buying": None, "Selling": 0}}


def test_spot_tazeyse_en_dar_makas_ve_baska_kaynaga_bakilmaz():
    svc, calls = servis({"live-xau": sq(3656.81, 3657.32)})
    out = asyncio.run(svc.xau_live(now=NOW))
    assert (out["bid"], out["ask"], out["price"]) == (3656.81, 3657.32, pytest.approx(3657.07, abs=0.01))
    assert out["source"] == mds.LIVE_SPOT_SOURCE and out["kind"] == "spot"
    assert out["age_seconds"] == 6 and out["stale"] is False
    assert calls == ["live-xau"]


def test_spot_yoksa_ikinci_spot_kaynagi():
    svc, calls = servis({"live-xau": httpx.ConnectError("yok"), "live-xau-alt": goldapi(3656.29)})
    out = asyncio.run(svc.xau_live(now=NOW))
    assert out["source"] == mds.LIVE_SPOT_ALT_SOURCE and out["bid"] == out["ask"] == 3656.29 and out["stale"] is False
    assert calls == ["live-xau", "live-xau-alt"]


def test_bozuk_spot_govdesi_ikinci_kaynaga_dusurur():
    svc, _ = servis({"live-xau": [{"ts": 1, "spreadProfilePrices": [{"bid": 0, "ask": 0}]}],
                     "live-xau-alt": goldapi(3656.29)})
    assert asyncio.run(svc.xau_live(now=NOW))["source"] == mds.LIVE_SPOT_ALT_SOURCE


def test_piyasa_kapaliyken_spot_bayat_doner_vekile_gecilmez():
    """Hafta sonu: spot kotasyonu eski, spot izleyen seri taze ama yanlış seviyede."""
    svc, calls = servis({"live-xau": sq(3656.81, 3657.32, age=timedelta(hours=30)),
                         "live-xau-alt": goldapi(3656.29, age=timedelta(hours=31))})
    out = asyncio.run(svc.xau_live(now=NOW))
    assert out["source"] == mds.LIVE_SPOT_SOURCE and out["stale"] is True
    assert calls == ["live-xau", "live-xau-alt"]


def test_spot_kaynaklari_hic_yoksa_spot_izleyen_sonra_vadeli():
    yok = httpx.ConnectError("yok")
    svc, _ = servis({"live-xau": yok, "live-xau-alt": yok,
                     "xau-intraday-fallback": yahoo(NOW - timedelta(minutes=2), price=3600.0)})
    out = asyncio.run(svc.xau_live(now=NOW))
    assert out["kind"] == "spot_proxy" and out["price"] == pytest.approx(3602.9) and out["stale"] is False
    svc, _ = servis({"live-xau": yok, "live-xau-alt": yok, "xau-intraday-fallback": yok,
                     "xau-intraday": yahoo(NOW - timedelta(minutes=5), price=3660.0)})
    assert asyncio.run(svc.xau_live(now=NOW))["kind"] == "futures"


def test_hicbir_kaynak_yoksa_hata_yukselir():
    yok = httpx.ConnectError("yok")
    svc, _ = servis({"live-xau": yok, "live-xau-alt": yok, "xau-intraday-fallback": yok, "xau-intraday": yok})
    with pytest.raises(httpx.ConnectError):
        asyncio.run(svc.xau_live(now=NOW))


def test_toplu_yoklama_ons_kur_ve_ziynet():
    svc, _ = servis({"live-xau": sq(3656.81, 3657.32), "live-usdtry": sq(51.62741, 51.62874), "live-ziynet": tablo()})
    out = asyncio.run(svc.live_quotes(now=NOW))
    assert out["ons"]["price"] == pytest.approx(3657.07, abs=0.01)
    assert out["usd_try"]["bid"] == 51.6274 and out["usd_try"]["ask"] == 51.6287 and out["usd_try"]["symbol"] == "USDTRY"
    quotes = out["ziynet"]["quotes"]
    assert set(quotes) == {"ALTIN", "AYAR22", "CEYREK_YENI", "YARIM_YENI", "TEK_YENI", "ATA_YENI"}
    assert quotes["CEYREK_YENI"] == {"alis": 9951.0, "satis": 10051.0}
    assert out["ziynet"]["stale"] is False and "usd_try" not in out["ziynet"]
    assert out["ziynet"]["as_of"] == (NOW - timedelta(seconds=30)).isoformat()


def test_kur_kaynagi_yoksa_tablodaki_kur_kullanilir():
    svc, _ = servis({"live-xau": sq(3656.81, 3657.32), "live-usdtry": httpx.ConnectError("yok"), "live-ziynet": tablo()})
    out = asyncio.run(svc.live_quotes(now=NOW))
    assert out["usd_try"]["source"] == mds.ZIYNET_SOURCE and out["usd_try"]["bid"] == 51.6269


def test_ziynet_kaynagi_yoksa_ons_ve_kur_yine_doner():
    svc, _ = servis({"live-xau": sq(3656.81, 3657.32), "live-usdtry": sq(51.62741, 51.62874),
                     "live-ziynet": httpx.ConnectError("yok")})
    out = asyncio.run(svc.live_quotes(now=NOW))
    assert out["ziynet"]["quotes"] == {} and out["ons"]["stale"] is False and out["usd_try"] is not None


def test_gram_ons_carpi_kurdan_saparsa_tablo_atilir():
    svc, _ = servis({"live-xau": sq(3656.81, 3657.32), "live-usdtry": sq(51.62741, 51.62874),
                     "live-ziynet": tablo(gram=607.01)})
    out = asyncio.run(svc.live_quotes(now=NOW))
    assert out["ziynet"]["quotes"] == {} and out["ziynet"]["rejected"] is True


def test_bayat_tablo_stale_ve_capraz_sinama_atlanir():
    svc, _ = servis({"live-xau": sq(3656.81, 3657.32), "live-usdtry": sq(51.62741, 51.62874),
                     "live-ziynet": tablo(gram=5000.0, age=timedelta(hours=3))})
    out = asyncio.run(svc.live_quotes(now=NOW))
    assert out["ziynet"]["stale"] is True and "ALTIN" in out["ziynet"]["quotes"]


def test_ziynet_govdesi_bozuk_gelirse_son_saglam_tablo_kullanilir():
    """Kaynak dakika başında yarım JSON dönebiliyor; kartlar bir yoklama boyunca boşalmasın."""
    def taze(gecen: timedelta) -> dict:
        return {"live-xau": sq(3656.81, 3657.32, age=timedelta(seconds=6) - gecen),
                "live-usdtry": sq(51.62741, 51.62874, age=timedelta(seconds=6) - gecen)}

    kaynaklar = {**taze(timedelta(0)), "live-ziynet": tablo()}
    svc, _ = servis(kaynaklar)
    asyncio.run(svc.live_quotes(now=NOW))
    kaynaklar["live-ziynet"] = ValueError("Expecting ',' delimiter")
    out = asyncio.run(svc.live_quotes(now=NOW + timedelta(seconds=40)))
    assert out["ziynet"]["quotes"]["CEYREK_YENI"]["satis"] == 10051.0 and out["ziynet"]["stale"] is False
    kaynaklar.update(taze(timedelta(minutes=20)))
    eski = asyncio.run(svc.live_quotes(now=NOW + timedelta(minutes=20)))
    assert eski["ziynet"]["stale"] is True and eski["ons"]["stale"] is False
