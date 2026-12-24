import httpx
from fastapi import APIRouter, HTTPException, Query, Response

from ..services.market_data_service import market_data_service
from ..services.momentum_service import momentum

router = APIRouter(prefix="/market", tags=["market-data"])


async def upstream(call):
    try:
        return await call
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    except (httpx.HTTPError, TimeoutError) as error:
        raise HTTPException(502, f"Harici veri kaynağına ulaşılamadı: {error}") from error


@router.get("/xau")
async def xau_history() -> dict:
    return await upstream(market_data_service.xau_history())


@router.get("/xau/intraday")
async def xau_intraday() -> dict:
    """5 dakikalık gün içi mumlar (hacim dahil)."""
    return await upstream(market_data_service.xau_intraday())


@router.get("/xau/live")
async def xau_live() -> dict:
    """Anlık ons fiyatı (gerçek spot, alış/satış)."""
    return await upstream(market_data_service.xau_live())


@router.get("/live")
async def live_quotes() -> dict:
    """Arayüzün canlı fiyat yoklaması: ons, USD/TRY ve Türkiye altın fiyatları."""
    return await upstream(market_data_service.live_quotes())


@router.get("/xau/momentum")
async def xau_momentum() -> dict:
    """Gün içi momentum gücü ve ilk destek/direncin kırılım olasılığı.

    Eşikler sabit değil; o seansın oynaklığına göre uyarlanır.
    """
    payload = await upstream(market_data_service.xau_intraday())
    # Seviye merdiveni günlük mumdan kurulur: gün içi akışın önceki seansı
    # kırpık geliyor ve pivotları olduğundan dar çıkarıyordu (ölçüldü:
    # 32,14 $ aralık, gerçeği 56,0 $). Günlük seri gelmezse momentum yine
    # hesaplanır, yalnız merdiven kabalaşır.
    try:
        history = await market_data_service.xau_history()
        daily = history.get("points", [])
    except Exception:
        daily = []
    try:
        result = momentum(payload["bars"], daily=daily)
    except ValueError as error:
        # Seans yeni başladıysa yeterli mum olmayabilir; bu bir arıza değil.
        raise HTTPException(503, str(error)) from error
    # Hangi akıştan hesaplandığı: vadeli akış susunca spot izleyen yedeğe düşülür
    # (market_data_service.xau_intraday) ve arayüz bunu okuyucuya yazar.
    result["feed"] = {"source": payload.get("source"), "fallback": bool(payload.get("fallback")),
                      "reason": payload.get("fallback_reason"), "primary_as_of": payload.get("primary_as_of"),
                      "primary_age_minutes": payload.get("primary_age_minutes"), "stale": bool(payload.get("stale"))}
    return result


@router.get("/fred", response_class=Response)
async def fred_series(id: str = Query(min_length=1)) -> Response:
    csv = await upstream(market_data_service.fred_series(id))
    return Response(csv, media_type="text/csv; charset=utf-8")


@router.get("/news")
async def news() -> dict:
    return await upstream(market_data_service.news())
