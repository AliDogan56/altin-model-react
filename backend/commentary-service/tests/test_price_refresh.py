"""Vadeli seri fiksten bağımsız tazelenir; bayat fiks pakete, metne ve karta girmez (2026-12-24)."""
import pandas as pd
import pytest

from app.services import live_price_service as live_mod
from app.services import price_data_service as prices_mod
from app.services.freshness_service import freshness_report


def _fut(dates, partial_last=False):
    df = pd.DataFrame({"date": pd.to_datetime(dates), "open": 100.0, "high": 102.0, "low": 99.0,
                       "close": [100.0 + i for i in range(len(dates))], "volume": 10.0})
    df["partial"] = False
    if partial_last:
        df.loc[df.index[-1], "partial"] = True
    return df


def _spot(dates):
    return pd.DataFrame({"date": pd.to_datetime(dates), "spot_close": [99.0 + i for i in range(len(dates))]})


def _blocked():
    raise RuntimeError("HTTP 403")


OLD = ["2026-09-25", "2026-09-28", "2026-09-29"]
NEW = OLD + ["2026-12-21", "2026-12-22", "2026-12-23"]


def test_futures_refresh_when_fix_source_is_blocked(tmp_path, monkeypatch):
    csv = tmp_path / "prices_daily.csv"
    monkeypatch.setattr(prices_mod, "PRICES_CSV", csv)
    monkeypatch.setattr(prices_mod, "fetch_lbma_pm", lambda: _spot(OLD))
    monkeypatch.setattr(prices_mod, "fetch_yahoo_daily", lambda symbol: _fut(OLD))
    assert prices_mod.update_prices().attrs["spot_error"] is None

    monkeypatch.setattr(prices_mod, "fetch_lbma_pm", _blocked)
    monkeypatch.setattr(prices_mod, "fetch_yahoo_daily", lambda symbol: _fut(NEW))
    df = prices_mod.update_prices()
    assert "403" in df.attrs["spot_error"]
    assert prices_mod.futures_ohlc(df).index[-1] == pd.Timestamp("2026-12-23")     # vadeli ilerledi
    assert prices_mod.spot_series(df).index[-1] == pd.Timestamp("2026-09-29")      # eski fiks korundu
    assert prices_mod.futures_ohlc(prices_mod.load_prices()).index[-1] == pd.Timestamp("2026-12-23")   # diske yazıldı


def test_first_run_without_fix_still_builds_table(tmp_path, monkeypatch):
    monkeypatch.setattr(prices_mod, "PRICES_CSV", tmp_path / "prices_daily.csv")
    monkeypatch.setattr(prices_mod, "fetch_lbma_pm", _blocked)
    monkeypatch.setattr(prices_mod, "fetch_yahoo_daily", lambda symbol: _fut(NEW))
    df = prices_mod.update_prices()
    assert len(prices_mod.futures_ohlc(df)) == len(NEW) and prices_mod.spot_series(df).empty
    assert df["basis"].dropna().empty


def test_futures_failure_still_raises(tmp_path, monkeypatch):
    monkeypatch.setattr(prices_mod, "PRICES_CSV", tmp_path / "prices_daily.csv")
    monkeypatch.setattr(prices_mod, "fetch_lbma_pm", lambda: _spot(OLD))
    monkeypatch.setattr(prices_mod, "fetch_yahoo_daily", lambda symbol: _blocked())
    with pytest.raises(RuntimeError):
        prices_mod.update_prices()


def test_reference_is_fix_only_while_fresh():
    prices = prices_mod.build_price_table(_spot(OLD), _fut(NEW))
    daily = prices_mod.futures_ohlc(prices)
    ref, is_fix = prices_mod.reference_series(prices, daily, 0.99, pd.Timestamp("2026-10-01"))
    assert is_fix and ref.index[-1] == pd.Timestamp("2026-09-29")
    ref, is_fix = prices_mod.reference_series(prices, daily, 0.99, pd.Timestamp("2026-12-24"))
    assert not is_fix and ref.index[-1] == pd.Timestamp("2026-12-23")
    assert len(ref) == len(daily)                                    # tamamı tek kaynaktan, harman yok
    assert ref.iloc[-1] == pytest.approx(daily["close"].iloc[-1] * 0.99)


def test_live_block_has_no_fix_comparison_without_fix(monkeypatch):
    quote = {"kaynak": "PAXG-USD", "fiyat": 3628.5, "zaman_utc": "2026-12-24T06:12:37+00:00", "onceki_kapanis": 3594.0}
    monkeypatch.setattr(live_mod, "_yahoo_intraday", lambda symbol: dict(quote))
    monkeypatch.setattr(live_mod, "_goldprice_spot", lambda: None)
    out = live_mod.live_snapshot(pd.Timestamp("2026-12-23"), 3600.0, 50.0, 0.99, ref_is_fix=False)
    live = out["canli_spot"]
    assert live["fikse_gore_pct"] is None and live["fikse_gore_dolar"] is None
    assert live["hareket_atr_kati"] == pytest.approx((3628.5 - 3600.0) / (50.0 * 0.99), abs=0.01)
    assert "LBMA" not in out["spot_referans"]["kaynak"]
    with_fix = live_mod.live_snapshot(pd.Timestamp("2026-12-23"), 3600.0, 50.0, 0.99)["canli_spot"]
    assert with_fix["fikse_gore_pct"] == pytest.approx(0.79)


def test_freshness_warns_in_plain_words():
    as_of = pd.Timestamp("2026-12-24")
    fresh = freshness_report(prices_mod.build_price_table(_spot(OLD), _fut(NEW)), None, None, as_of)
    assert any("fiksi güncel değil" in w for w in fresh["uyarilar"]) and not any("LBMA" in w for w in fresh["uyarilar"])
    assert not any("Vadeli günlük seri" in w for w in fresh["uyarilar"])
    stale = freshness_report(prices_mod.build_price_table(_spot(OLD), _fut(OLD)), None, None, as_of)
    assert any("Vadeli günlük seri 86 gündür" in w for w in stale["uyarilar"])
    empty = freshness_report(prices_mod.build_price_table(_spot([]), _fut(NEW)), None, None, as_of)
    assert empty["fiyat"]["spot_lbma_pm"] is None and empty["fiyat"]["basis_son"] is None


def _quotes(symbol):
    return {"PAXG-USD": {"kaynak": "PAXG-USD", "fiyat": 3626.0, "zaman_utc": "2026-12-24T10:17:00+00:00", "onceki_kapanis": 3594.0},
            "GC=F": {"kaynak": "GC=F", "fiyat": 3669.0, "zaman_utc": "2026-12-24T10:17:00+00:00", "onceki_kapanis": 3618.6}}[symbol]


def _spot_quote(price=3651.0, **extra):
    return {"kaynak": live_mod.SPOT_SOURCE, "fiyat": price, "zaman_utc": "2026-12-24T10:17:20+00:00", "bayat": False, **extra}


def test_live_price_prefers_platform_spot_quote(monkeypatch):
    monkeypatch.setattr(live_mod, "_yahoo_intraday", _quotes)
    monkeypatch.setattr(live_mod, "_platform_spot", lambda: _spot_quote())
    monkeypatch.setattr(live_mod, "_goldprice_spot", lambda: pytest.fail("spot varken ikinci kaynak sorulmamalı"))
    live = live_mod.live_snapshot(pd.Timestamp("2026-12-23"), 3604.5, 50.0, 0.9961, ref_is_fix=False)["canli_spot"]
    assert live["fiyat"] == 3651.0 and live["kaynak"] == live_mod.SPOT_SOURCE
    # önceki kapanışa göre değişim tek serinin kendi oranı: spot ÷ vekilin kapanışı değil
    assert live["onceki_kapanisa_gore_pct"] == pytest.approx((3626.0 / 3594.0 - 1) * 100, abs=0.01)
    assert live_mod.current_price() == 3651.0


def test_live_price_falls_back_to_proxy_without_spot(monkeypatch):
    monkeypatch.setattr(live_mod, "_yahoo_intraday", _quotes)
    monkeypatch.setattr(live_mod, "_platform_spot", lambda: None)
    monkeypatch.setattr(live_mod, "_goldprice_spot", lambda: None)
    live = live_mod.live_snapshot(pd.Timestamp("2026-12-23"), 3604.5, 50.0, 0.9961, ref_is_fix=False)["canli_spot"]
    assert live["fiyat"] == 3626.0 and "PAXG" in live["kaynak"]
    assert live_mod.current_price() == 3626.0


def test_implausible_spot_quote_is_ignored(monkeypatch):
    monkeypatch.setattr(live_mod, "_yahoo_intraday", _quotes)
    monkeypatch.setattr(live_mod, "_platform_spot", lambda: _spot_quote(365.1))       # kaymış ondalık
    monkeypatch.setattr(live_mod, "_goldprice_spot", lambda: None)
    out = live_mod.live_snapshot(pd.Timestamp("2026-12-23"), 3604.5, 50.0, 0.9961, ref_is_fix=False)
    assert out["canli_spot"]["fiyat"] == 3626.0 and "spot_kotasyon" not in out


class _Response:
    def __init__(self, body):
        self.body = body

    def raise_for_status(self):
        return None

    def json(self):
        return self.body


def test_platform_spot_accepts_only_real_spot(monkeypatch):
    monkeypatch.delenv("MARKET_SERVICE_URL", raising=False)
    monkeypatch.setattr(live_mod.httpx, "get", lambda *a, **k: pytest.fail("adres yokken istek atılmamalı"))
    assert live_mod._platform_spot() is None
    monkeypatch.setenv("MARKET_SERVICE_URL", "http://market-service:8001/")
    seen = []
    body = {"price": 3651.02, "as_of": "2026-12-24T10:20:33+00:00", "kind": "spot", "stale": False}
    monkeypatch.setattr(live_mod.httpx, "get", lambda url, **k: seen.append(url) or _Response(body))
    assert live_mod._platform_spot()["fiyat"] == 3651.02
    assert seen == ["http://market-service:8001/v1/market/xau/live"]
    body["kind"] = "spot_proxy"                                                  # servis vekile düşmüş
    assert live_mod._platform_spot() is None

    def boom(*a, **k):
        raise live_mod.httpx.ConnectError("kapalı")
    monkeypatch.setattr(live_mod.httpx, "get", boom)
    assert live_mod._platform_spot() is None


def test_spot_source_has_plain_name():
    from app.services.commentary_pipeline import plain_source
    assert plain_source(live_mod.SPOT_SOURCE) == "spot altın"
    assert plain_source("PAXG-USD (spot izleyen)") == "spot izleyen seri"
