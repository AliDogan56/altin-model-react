"""Bülten türleri, olaya bağlı tetik, hafıza, tekrar kapısı, editör ve hata sonrası geri çekilme; ağ yok."""
import dataclasses
import datetime as dt
import json

import pytest

from app.services import commentary_job_service as job_mod
from app.services import commentary_pipeline as cp
from app.services import commentary_store as store_mod
from app.services import edition_memory as mem
from app.services import repetition as rep
from app.services.commentary_store import CommentaryStore
from app.services.edition_policy import EditionRules, decide, edition_state, market_open
from app.services.llm_config import LlmSettings, ProviderConfig, RoleConfig
from app.services.llm_gateway import TokenUsage
from app.services.run_planner import input_fingerprint, inputs_changed
from tests.conftest import FIXTURES
from tests.test_pipeline_and_api import isolated_dirs, mock_llm  # noqa: F401 — fixture

UTC = dt.UTC
HOLIDAYS = {dt.date(2026, 12, 25)}


def at(day: int, hour: int, minute: int = 0, month: int = 12) -> dt.datetime:
    return dt.datetime(2026, month, day, hour, minute, tzinfo=UTC)


def test_market_open_follows_new_york_week_and_holidays():
    assert market_open(at(23, 12)) is True                      # çarşamba öğlen
    assert market_open(at(23, 22, 30)) is False                 # günlük ara (17:30 New York)
    assert market_open(at(18, 22, 30)) is False                 # cuma kapanıştan sonra
    assert market_open(at(19, 12)) is False                     # cumartesi
    assert market_open(at(20, 22, 30)) is False and market_open(at(20, 23, 30)) is True   # pazar 18:00 New York'ta açılır
    assert market_open(at(25, 14), HOLIDAYS) is False           # tatil günü
    assert market_open(at(24, 23), HOLIDAYS) is False           # tatil arifesi akşam seansı
    assert market_open(at(25, 23, 30), HOLIDAYS) is False       # 25 Aralık 2026 cuma: akşamı zaten hafta sonu
    midweek = {dt.date(2026, 12, 23)}
    assert market_open(at(23, 14), midweek) is False and market_open(at(23, 23, 30), midweek) is True   # hafta içi tatil akşamı yeniden açılır
    assert market_open(at(25, 14)) is True                      # takvimde tatil yoksa açık sayılır


def state_at(last: dt.datetime, **over) -> dict:
    base = {"last_generation": last.isoformat(), "last_generation_price": 3600.0, "last_bulletin": last.isoformat(), "last_close": None,
            "updates_today": 0, "watch": {"direnc": [3650.0, 3700.0], "destek": [3560.0], "atr_pct": 1.6}}
    return {**base, **over}


def test_decide_closed_market_writes_nothing_and_first_run_is_a_bulletin():
    assert decide({}, at(25, 14), 3600.0, is_open=False) == (True, "bulten", "first_generation")
    # Ölçülen olay (25 Aralık 2026): kapalı piyasada azami yaş kuralı tam tur attırıyordu.
    assert decide(state_at(at(24, 9)), at(25, 14), 3700.0, is_open=False) == (False, None, "piyasa kapalı")


def test_decide_morning_bulletin_and_evening_summary_once_a_day():
    yesterday = at(22, 19)                                       # 22:00 Türkiye, salı
    assert decide(state_at(yesterday), at(23, 5), 3601.0, is_open=True)[0] is False                 # 08:00 Türkiye: henüz erken
    assert decide(state_at(yesterday), at(23, 6, 5), 3601.0, is_open=True) == (True, "bulten", "sabah bülteni")
    morning = at(23, 6, 5)
    assert decide(state_at(morning), at(23, 12), 3601.0, is_open=True)[0] is False                  # bülten bugün yazıldı
    assert decide(state_at(morning), at(23, 19, 1), 3601.0, is_open=True) == (True, "kapanis", "gün sonu özeti")
    assert decide(state_at(morning, last_close=at(23, 19, 1).isoformat()), at(23, 19, 30), 3601.0, is_open=True)[0] is False
    friday = at(18, 6, 5)
    assert decide(state_at(friday), at(18, 19, 1), 3601.0, is_open=True) == (True, "kapanis", "hafta sonu özeti")


def test_decide_update_needs_an_event():
    morning = at(23, 6, 5)
    s = state_at(morning)
    assert decide(s, at(23, 6, 40), 3640.0, is_open=True)[2].startswith("asgari aralık dolmadı")
    quiet = decide(s, at(23, 9), 3610.0, is_open=True)                                   # %0,28 < 1,6 × 0,5 = %0,8
    assert quiet[0] is False and "olay yok" in quiet[2]
    moved = decide(s, at(23, 9), 3630.0, is_open=True)                                   # %0,83
    assert moved[:2] == (True, "guncelleme") and "olağan dalgalanmanın 0.5 katı" in moved[2]
    assert decide({**s, "watch": {}}, at(23, 9), 3610.0, is_open=True, rules=EditionRules(move_pct=0.25))[:2] == (True, "guncelleme")   # dalgalanma bilinmiyor: sabit eşik
    crossed = decide({**s, "last_generation_price": 3645.0}, at(23, 9), 3652.0, is_open=True)    # %0,19 ama direnç geçildi
    assert crossed[:2] == (True, "guncelleme") and "direnç geçildi" in crossed[2]
    assert "destek geçildi" in decide({**s, "last_generation_price": 3565.0}, at(23, 9), 3558.0, is_open=True)[2]
    events = [(at(23, 13, 30), "Amerika enflasyon verisi")]
    assert decide(s, at(23, 13, 40), 3601.0, is_open=True, events=events)[0] is False     # açıklandı ama 15 dakika dolmadı
    assert decide(s, at(23, 13, 46), 3601.0, is_open=True, events=events) == (True, "guncelleme", "takvim: Amerika enflasyon verisi açıklandı")
    after = state_at(at(23, 13, 46))
    assert decide(after, at(23, 15), 3601.0, is_open=True, events=events)[0] is False     # aynı olay ikinci kez tetiklemez
    assert "güncelleme sınırı" in decide({**s, "updates_today": 4}, at(23, 9), 3700.0, is_open=True)[2]


def test_edition_state_reads_stored_versions():
    recent = [{"edition": "guncelleme", "generated_at": at(23, 10).isoformat(), "live": {"price": 3630.0}, "watch": {"atr_pct": 1.5}},
              {"edition": "guncelleme", "generated_at": at(22, 20).isoformat(), "live": {"price": 3620.0}},
              {"edition": "bulten", "generated_at": at(23, 6, 5).isoformat(), "live": {"price": 3600.0}},
              {"generated_at": at(22, 6).isoformat()}]                                    # eski sürüm: tür yok → bülten
    s = edition_state(recent, at(23, 11))
    assert s["last_generation_price"] == 3630.0 and s["watch"] == {"atr_pct": 1.5} and s["updates_today"] == 1
    assert s["last_bulletin"] == at(23, 6, 5).isoformat() and s["last_close"] is None
    assert edition_state([], at(23, 11))["last_generation"] is None


def test_memory_hides_numbers_and_measures_the_change():
    prev = {"generated_at": at(23, 6, 5).isoformat(), "edition_label": "Sabah bülteni", "headline": "Ons altın 3.600 dolarda yatay", "summary": "Yüzde 0,2 geriledi.",
            "live": {"price": 3600.0}, "watch": {"direnc": [3650.0, 3700.0], "destek": [3560.0]},
            "sections": [{"id": "giris", "text": "İyi günler. Ons altın 3.600 dolar. Devamı var."}]}
    view = mem.previous_view(prev)
    assert view["yazildi_turkiye"] == "09:05" and "3" not in view["manset"] and view["bolum_acilislari"] == {"giris": "İyi günler."}
    heads = [{"baslik": "Yeni haber", "kaynak": "K", "zaman_utc": at(23, 8).isoformat()}, {"baslik": "Eski haber", "kaynak": "K", "zaman_utc": at(23, 5).isoformat()}]
    d = mem.delta(prev, {"canli": {"fiyat": 3660.0}}, heads, now=at(23, 9, 5))
    assert d["gecen_dakika"] == 180 and d["degisim_pct"] == 1.67 and d["yon"] == "yükseldi"
    assert d["gecilen_seviyeler"] == [{"seviye": 3650.0, "ne_oldu": "direnç yukarı geçildi"}] and [h["baslik"] for h in d["yeni_basliklar"]] == ["Yeni haber"]
    assert mem.delta(None, {}, []) is None and mem.previous_view(None) is None


def test_repetition_ignores_greeting_and_numbers():
    old = {"headline": "Ons altın 3.600 dolarda", "summary": "Masa aşağı yönlü riskleri öne çıkarıyor.",
           "sections": [{"id": "giris", "text": "İyi günler. Masamızın ekranlarında saat 09:05 itibarıyla ons altın 3.600 dolar. Gün sakin."},
                        {"id": "seviyeler", "text": "Şimdi seviyelere bakalım. Yukarıda ilk direnç 3.650 dolar."}]}
    same = {"headline": "x", "summary": "y", "sections": [{"id": "giris", "text": "İyi günler. Masamızın ekranlarında saat 13:10 itibarıyla ons altın 3.640 dolar. Hareket var."},
                                                         {"id": "seviyeler", "text": "Direnç artık 3.700 dolar ve fiyat ona yaklaşıyor bugün."}]}
    m = rep.measure(same, [old])
    assert m["same_openers"] == ["giris"] and 0 < m["repeat_ratio"] < 1          # selam atlanır, sayılar maskelenir
    assert rep.measure(same, []) == {"repeat_ratio": 0.0, "same_openers": []}
    assert rep.measure(old, [old])["repeat_ratio"] == 1.0
    problems = rep.repetition_problems({"repeat_ratio": 0.4, "same_openers": ["giris"]}, 0.12)
    assert len(problems) == 2 and "giris" in problems[0] and "yüzde 40" in problems[1]
    assert rep.repetition_problems({"repeat_ratio": 0.4, "same_openers": []}, 0) == []      # 0 = kapalı
    assert rep.normalize("Bu bir yatırım tavsiyesi değildir.") == ""


def test_titles_follow_the_day_not_the_model():
    assert cp.day_mood({"canli": {"hareket_atr_kati": 0.05}}) == "sakin" and cp.day_mood({"canli": {"hareket_atr_kati": -0.98}}) == "dusus"
    assert cp.day_mood({"canli": {"onceki_kapanisa_gore_pct": 0.6}}) == "yukselis" and cp.day_mood({}) == "belirsiz"
    assert cp.day_mood({"canli": {"onceki_kapanisa_gore_pct": 0.02, "hareket_atr_kati": -0.35}}) == "sakin"      # ölçülen olay: kat vekil serinin farkını taşıyordu
    assert cp.day_mood({"canli": {"onceki_kapanisa_gore_pct": -1.6, "hareket_atr_kati": -0.98}}) == "dusus"
    assert cp.day_mood({"canli": {"onceki_kapanisa_gore_pct": 0.3, "hareket_atr_kati": 0.18}}) == "sakin"
    assert cp.section_titles("bulten", "sakin")["neden"] == "Bugün neden sakin" and cp.section_titles("bulten", "dusus")["neden"] == "Neden düştü"
    assert cp.section_titles("kapanis", "sakin", week_close=True)["giris"] == "Hafta nasıl kapandı" and cp.edition_label("kapanis", True) == "Hafta sonu özeti"
    assert cp.edition_ids("guncelleme") == ["degisim", "seviyeler", "masa"] and "sesler" not in cp.edition_ids("bulten")
    assert cp.budget_problems([{"id": "seviyeler", "metin": " ".join(["k"] * 20)}], "guncelleme") == [] and cp.budget_problems([{"id": "seviyeler", "metin": " ".join(["k"] * 20)}])


def test_update_edition_end_to_end_with_mock(isolated_dirs):
    llm = mock_llm()
    snapshot = json.loads((FIXTURES / "snapshot.json").read_text())
    store = CommentaryStore()
    bulletin = cp.run_full_pipeline(llm, log=lambda *_: None)
    assert bulletin["edition"] == "bulten" and "technical_analyst" not in bulletin["usage"] and bulletin["sections"][1]["title"] == "Neden düştü"   # fixture: −0,98 kat
    assert bulletin["watch"]["atr_pct"] == 1.67 and len(bulletin["watch"]["direnc"]) == 3
    first = store.save(bulletin, snapshot, "sabah bülteni", {"total": 1})
    assert first["base"] is None and first["edition_label"] == "Sabah bülteni"
    import time; time.sleep(1.05)   # sürüm adı saniye çözünürlüklü
    update = cp.run_fast_pipeline(llm, log=lambda *_: None, edition="guncelleme", previous=store.recent())
    assert [s["id"] for s in update["sections"]] == ["degisim", "seviyeler", "masa"] and update["sections"][0]["title"] == "Ne değişti"
    assert update["quality"]["compared_versions"] == 1 and update["quality"]["corrected"] is True      # sahte model aynı metni yazar: tekrar kapısı düzeltme ister
    second = store.save(update, snapshot, "fiyat oynadı", {"total": 1})
    assert second["base"]["version"] == first["version"] and len(second["base"]["sections"]) == 8 and second["base"]["edition_label"] == "Sabah bülteni"
    assert [i["edition"] for i in store.recent()] == ["guncelleme", "bulten"] and store.recent(1)[0]["version"] == second["version"]
    rows = (isolated_dirs / "ledger" / "quality_runs.csv").read_text().splitlines()
    assert rows[0].startswith("version,edition") and len(rows) == 3 and ",guncelleme," in rows[2]
    state = edition_state(store.recent(), dt.datetime.now(UTC))
    assert state["updates_today"] == 1 and state["watch"]["atr_pct"] == 1.67
    close = cp.run_full_pipeline(llm, log=lambda *_: None, edition="kapanis", previous=store.recent(), week_close=True)
    assert [s["id"] for s in close["sections"]] == ["giris", "neden", "seviyeler", "takvim", "kapanis"] and close["edition_label"] == "Hafta sonu özeti"


def _output(n="3.637"):
    return {"baslik": "B", "manset": f"Ons altın {n} dolar", "ozet": "Özet.", "bolumler": [{"id": i, "baslik": cp.BOLUM_BASLIK[i], "metin": f"{i} metni {n} dolar"} for i in cp.edition_ids("guncelleme")]}


def test_editor_cannot_touch_numbers(monkeypatch):
    llm = LlmSettings(providers={"m": ProviderConfig("m", "mock")}, roles={"editor": RoleConfig("editor", "m", "mock-1")})
    assert cp.edit_text(LlmSettings(), _output(), "guncelleme", lambda out: [])[2] == "editör rolü tanımlı değil"
    answers = []
    monkeypatch.setattr(cp, "ask", lambda *a, **k: (json.dumps(answers[-1], ensure_ascii=False), TokenUsage(10, 5), "m/mock-1"))
    better = _output(); better["bolumler"][0]["metin"] = "degisim metni temiz 3.637 dolar"; better["bolumler"][0]["baslik"] = "Editörün başlığı"
    answers.append(better)
    out, usage, note = cp.edit_text(llm, _output(), "guncelleme", lambda out: [])
    assert note == "düzeltildi" and out["bolumler"][0]["metin"].startswith("degisim metni temiz") and out["bolumler"][0]["baslik"] == "Ne değişti" and usage["input_tokens"] == 10
    answers.append(_output("3.640"))                                   # her alanda sayı değişmiş → atılır, kullanım yine sayılır
    out, usage, note = cp.edit_text(llm, _output(), "guncelleme", lambda out: [])
    assert "sayılar değişmiş" in note and out == _output() and usage is not None
    mixed = _output(); mixed["bolumler"][0]["metin"] = "degisim metni temiz 3.637 dolar"; mixed["bolumler"][1]["metin"] = "seviyeler metni 3.700 dolar"
    answers.append(mixed)                                              # bir alanda sayı değişmiş: o alan geri alınır, diğer düzeltme kalır
    out, _, note = cp.edit_text(llm, _output(), "guncelleme", lambda out: [])
    assert note == "düzeltildi (1 alan sayı değiştiği ya da kısaldığı için geri alındı)" and out["bolumler"][0]["metin"].startswith("degisim metni temiz") and out["bolumler"][1]["metin"] == "seviyeler metni 3.637 dolar"
    answers.append(better)
    assert "yasak terim" in cp.edit_text(llm, _output(), "guncelleme", lambda out: ["yasak terim"] if "temiz" in out["bolumler"][0]["metin"] else [])[2]   # editörün getirdiği sorun
    assert cp.edit_text(llm, _output(), "guncelleme", lambda out: [f"degisim {len(out['bolumler'][0]['metin'].split())} kelime (en az 50)"])[2] == "düzeltildi"      # anlatıcıdan kalan sorun editörü düşürmez
    answers.append({**_output(), "bolumler": _output()["bolumler"][:2]})
    assert "atıldı" in cp.edit_text(llm, _output(), "guncelleme", lambda out: [])[2]
    monkeypatch.setattr(cp, "ask", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("429")))
    assert cp.edit_text(llm, _output(), "guncelleme", lambda out: [])[1:] == (None, "editör çağrısı başarısız: 429")


def test_update_goes_deep_only_when_measured_data_changes():
    pkg = {"takvim": {"olaylar": [1]}, "faiz_beklentisi": {"p": 1}, "enflasyon": {"y": 3}, "pozisyon": {"n": 1}, "makro_son": {"a": 1}}
    fp = input_fingerprint(pkg, [{"baslik": f"b{i}"} for i in range(6)], [{"etiket": "Yorumcu 1", "yon": "temkinli"}])
    noisy = input_fingerprint({**pkg, "takvim": {"olaylar": [2]}}, [{"baslik": f"yeni{i}"} for i in range(6)], [])
    assert inputs_changed(fp, noisy)[0] is True and inputs_changed(fp, noisy, data_only=True) == (False, "veriler aynı")
    assert inputs_changed(fp, input_fingerprint({**pkg, "makro_son": {"a": 2}}, [], []), data_only=True) == (True, "makro_son değişti")


def test_failed_generation_backs_off_and_updates_are_not_narrated(tmp_path, monkeypatch):
    monkeypatch.setattr(store_mod, "VERSIONS_DIR", tmp_path / "versions")
    monkeypatch.setattr(store_mod, "RUNS_CSV", tmp_path / "ledger" / "commentary_runs.csv")
    monkeypatch.setattr(job_mod, "LEDGER_DIR", tmp_path / "ledger")
    monkeypatch.setattr(job_mod, "current_price", lambda: 3600.0)
    monkeypatch.setattr(job_mod, "settings", dataclasses.replace(job_mod.settings, auto_narrate=True, commentator_refresh_minutes=0, failure_backoff_minutes=15))
    svc = job_mod.CommentaryJobService()
    calls = []

    def boom(reason, edition="bulten"):
        calls.append(edition); raise RuntimeError("anchor metni denetimi geçemedi")
    monkeypatch.setattr(svc, "_generate", boom)
    first = svc.run_cycle()
    assert first["generated"] is False and "denetimi geçemedi" in first["error"] and calls == ["bulten"] and svc.failures == 1
    second = svc.run_cycle()                                           # beş dakika sonraki döngü: yeniden denemez
    assert calls == ["bulten"] and "son üretim hatasından sonra bekleniyor" in second["reason"]
    svc.retry_after = dt.datetime.now(UTC) - dt.timedelta(minutes=1)
    svc.run_cycle()
    assert calls == ["bulten", "bulten"] and svc.failures == 2 and (svc.retry_after - dt.datetime.now(UTC)).total_seconds() > 25 * 60   # 30 dk: ikiye katlandı
    status = svc.status()
    assert status["failures"] == 2 and status["trigger"]["max_updates_per_day"] == 4 and status["repeat"]["window"] == 3
    monkeypatch.setattr(job_mod, "narrate", lambda *a, **k: pytest.fail("güncelleme seslendirilmemeli"))
    assert svc.maybe_narrate({"version": "v", "edition": "guncelleme"}) is None and svc.last_narration_skip == "kısa güncelleme seslendirilmez"


def test_weekday_next_to_a_date_must_match_the_calendar():
    from app.services.output_audit import audit_text, weekday_problems
    today = dt.date(2026, 12, 25)
    wrong = weekday_problems("8 Ocak 2027 Perşembe günü saat 16:30'da istihdam raporu açıklanacak.", today)     # canlıda ölçülen hata
    assert len(wrong) == 1 and "8 Ocak 2027 Cuma günüdür" in wrong[0] and "Perşembe" in wrong[0]
    assert weekday_problems("8 Ocak 2027 Cuma günü ve 8 Ocak Cuma günü rapor var.", today) == []
    assert weekday_problems("8 Ocak Perşembe günü rapor var.", today)                      # yıl yok: gelecek ocak
    assert weekday_problems("Cuma, 8 Ocak tarihinde ve Perşembe günü 8 Ocak'ta", today)[0].count("Perşembe") == 1
    assert weekday_problems("25 Aralık Cuma günü piyasa kapalı.", today) == [] and weekday_problems("Cuma günü kapanış 8 dolar yukarıda.", today) == []
    assert "geçerli bir tarih değil" in weekday_problems("31 Şubat Salı", today)[0]
    assert weekday_problems("İstihdam raporu 8 OCAK CUMA günü.", today) == []
    assert any("uyuşmuyor" in p for p in audit_text("1 Ocak 2027 Pazartesi günü piyasa kapalı.", {"t": "2027-01-01", "n": [1, 2027]}))
    from app.services.market_inputs_service import calendar_events
    events = calendar_events(14, dt.date(2026, 12, 28))["olaylar"]
    assert events and all(e["tarih_turkce"].endswith(e["gun_adi"]) for e in events) and any(e["tarih_turkce"] == "8 Ocak Cuma" for e in events)


def test_wrong_weekday_is_repaired_from_the_calendar():
    from app.services.output_audit import repair_weekdays, weekday_problems
    today = dt.date(2026, 12, 25)
    assert repair_weekdays("8 Ocak 2027 Perşembe günü saat 16:30'da rapor var.", today) == ("8 Ocak 2027 Cuma günü saat 16:30'da rapor var.", 1)
    assert repair_weekdays("Perşembe günü 8 Ocak'ta ve salı, 12 Ocak'ta", today) == ("Cuma günü 8 Ocak'ta ve salı, 12 Ocak'ta", 1)
    both = "7 Ocak Perşembe, 8 Ocak Cuma günü iki veri var."                   # Perşembe önceki tarihe ait: dokunulmaz
    assert repair_weekdays(both, today) == (both, 0) and weekday_problems(both, today) == []
    assert repair_weekdays("31 Şubat Salı", today) == ("31 Şubat Salı", 0)      # geçersiz tarih onarılmaz, denetim bildirir
    out = {"manset": "M", "ozet": "8 Ocak 2027 Perşembe", "bolumler": [{"id": "takvim", "metin": "1 Ocak 2027 Pazartesi tatil."}]}
    logs = []
    fixed = cp.repair_dates(out, logs.append)
    assert fixed["ozet"] == "8 Ocak 2027 Cuma" and fixed["bolumler"][0]["metin"] == "1 Ocak 2027 Cuma tatil." and "2 yer" in logs[0]


def test_daily_quota_is_remembered_instead_of_retried(monkeypatch):
    from app.services import llm_gateway as gw
    body = "Quota exceeded ... Generate content requests per day limit exceeded on Free Tier. Please retry in 16h2m16.5s."
    assert gw.quota_wait_seconds(body) == 16 * 3600 + 2 * 60 + 16.5
    assert gw.quota_wait_seconds("Rate limit reached. Please retry in 7.5s.") is None and gw.quota_wait_seconds("limit", "20") is None   # dakikalık sınır: bekle, yeniden dene
    assert gw.quota_wait_seconds("requests per day limit exceeded") == 3600 and gw.quota_wait_seconds("x", "900") == 900
    calls = []

    class Response:
        status_code, text, headers = 429, body, {}

    class Client:
        def __init__(self, *a, **k): pass
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def post(self, *a, **k): calls.append(1); return Response()
    monkeypatch.setattr(gw.httpx, "Client", Client)
    monkeypatch.setattr(gw.time, "sleep", lambda s: pytest.fail("günlük kotada beklenmemeli"))
    monkeypatch.setattr(gw, "_QUOTA_UNTIL", {})
    provider = gw.PROVIDER_CLASSES["openai_compatible"](ProviderConfig("g", "openai_compatible", base_url="https://x/v1"))
    with pytest.raises(RuntimeError, match="günlük kota dolu"):
        provider.complete("s", "u", None, 10, "ana-model")
    with pytest.raises(RuntimeError, match="atlanıyor"):
        provider.complete("s", "u", None, 10, "ana-model")
    assert len(calls) == 1 and gw.quota_status()["g/ana-model"] >= 961       # ikinci çağrı hiç istek atmadı
    llm = LlmSettings(providers={"g": ProviderConfig("g", "openai_compatible", base_url="https://x/v1"), "m": ProviderConfig("m", "mock")},
                      roles={"anchor": RoleConfig("anchor", "g", "ana-model", fallbacks=[{"provider": "m", "model": "mock-1"}])})
    assert gw.ask(llm, "anchor", "s", "u", cp.SUNUM_SCHEMA)[2] == "m/mock-1" and len(calls) == 1


def test_editor_may_not_shrink_a_section(monkeypatch):
    llm = LlmSettings(providers={"m": ProviderConfig("m", "mock")}, roles={"editor": RoleConfig("editor", "m", "mock-1")})
    original = _output(); original["bolumler"][1]["metin"] = "seviyeler bölümü yirmi kelimeye yakın bir metin taşıyor ve editör bunu yarıya indirmeye kalkıyor 3.637 dolar"
    shorter = json.loads(json.dumps(original)); shorter["bolumler"][1]["metin"] = "seviyeler kısa 3.637 dolar"; shorter["bolumler"][0]["metin"] = "degisim metni düzgün 3.637 dolar"
    monkeypatch.setattr(cp, "ask", lambda *a, **k: (json.dumps(shorter, ensure_ascii=False), TokenUsage(10, 5), "m/mock-1"))
    out, _, note = cp.edit_text(llm, original, "guncelleme", lambda out: [])
    assert out["bolumler"][1]["metin"] == original["bolumler"][1]["metin"] and out["bolumler"][0]["metin"] == "degisim metni düzgün 3.637 dolar" and "1 alan" in note
