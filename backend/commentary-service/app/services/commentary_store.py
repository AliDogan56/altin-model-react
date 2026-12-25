"""Yorum sürümleri: DATA_DIR/versions/<sürüm>/commentary.json + `current` sembolik bağı (atomik değişir).
API sözleşmesi İngilizce alanlardır; istem paketleri (latest/*.json) Türkçe anahtar taşır."""
from __future__ import annotations

import csv
import datetime as dt
import json
import os
import shutil

from ..config import settings
from ..market_constants import LEDGER_DIR, VERSIONS_DIR
from .narration_service import NARRATION_FILE, read_meta

DISCLAIMER = "Bu metin masanın o anki okumasıdır, yatırım tavsiyesi değildir."
RUNS_CSV = LEDGER_DIR / "commentary_runs.csv"
QUALITY_CSV = "quality_runs.csv"
QUALITY_FIELDS = ["version", "edition", "run_mode", "words", "repeat_ratio", "same_openers", "compared_versions", "corrected", "editor"]
BASE_FIELDS = ("version", "generated_at", "edition", "edition_label", "headline", "summary", "sections")


class CommentaryStore:
    def latest(self) -> dict | None:
        link = VERSIONS_DIR / "current"
        if not link.exists():
            return None
        item = json.loads((link.resolve() / "commentary.json").read_text())
        item["narration"] = read_meta(link.resolve())   # ses üretilmediyse None; arayüz cihaz sesine düşer
        try:
            item["age_seconds"] = int((dt.datetime.now(dt.UTC) - dt.datetime.fromisoformat(item["generated_at"])).total_seconds())
        except (KeyError, ValueError):
            item["age_seconds"] = None
        return item

    def recent(self, limit: int | None = None) -> list[dict]:
        """Saklanan sürümler, en yeni önce (`KEEP_VERSIONS` kadar). Bülten politikası, hafıza ve tekrar kapısı bunu okur;
        bozuk sürüm atlanır."""
        if not VERSIONS_DIR.exists():
            return []
        out = []
        for path in sorted((p for p in VERSIONS_DIR.iterdir() if p.is_dir() and not p.is_symlink()), reverse=True)[:limit]:
            try:
                out.append(json.loads((path / "commentary.json").read_text()))
            except (OSError, ValueError):
                continue
        return out

    def _base_for(self, edition: str) -> dict | None:
        """Kısa güncellemenin altında gösterilecek son tam metin (sabah bülteni ya da gün sonu özeti)."""
        if edition != "guncelleme":
            return None
        for item in self.recent():
            if (item.get("edition") or "bulten") != "guncelleme":
                return {k: item.get(k) for k in BASE_FIELDS} | {"edition": item.get("edition") or "bulten", "edition_label": item.get("edition_label") or "Önceki yorum"}
        return None

    def save(self, anchor_output: dict, snapshot: dict, trigger_reason: str, durations: dict) -> dict:
        version = dt.datetime.now(dt.UTC).replace(microsecond=0).strftime("%Y%m%dT%H%M%SZ")
        version_dir = VERSIONS_DIR / version
        version_dir.mkdir(parents=True, exist_ok=True)
        live = snapshot.get("canli") or {}
        fix = snapshot.get("spot_lbma_pm") or {}
        usage = anchor_output.get("usage") or {}
        item = {
            "version": version,
            "as_of": anchor_output.get("as_of"),
            "generated_at": dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat(),
            "run_mode": anchor_output.get("run_mode") or settings.pipeline_mode,
            "edition": anchor_output.get("edition") or "bulten",
            "edition_label": anchor_output.get("edition_label") or "",
            "trigger": {"reason": trigger_reason, "price": live.get("fiyat")},
            "live": {"price": live["fiyat"], "source": live.get("kaynak", ""), "time_utc": snapshot.get("canli_zaman_utc"),
                     "change_vs_fix_pct": live.get("fikse_gore_pct"), "change_vs_fix_usd": live.get("fikse_gore_dolar"),
                     "change_vs_prev_close_pct": live.get("onceki_kapanisa_gore_pct"), "atr_multiple": live.get("hareket_atr_kati")} if live else None,
            "official_fix": {"date": fix["tarih"], "price": fix["fiyat"]} if fix else None,
            "title": anchor_output.get("title", ""),
            "headline": anchor_output.get("headline", ""),
            "summary": anchor_output.get("summary", ""),
            "sections": [{"id": s["id"], "title": s["title"], "text": s["text"]} for s in anchor_output.get("sections", [])],
            "usage": usage,
            "durations_seconds": durations,
            "disclaimer": DISCLAIMER,
            "base": self._base_for(anchor_output.get("edition") or "bulten"),
            "watch": anchor_output.get("watch") or {},       # izlenen seviyeler ve olağan dalgalanma: sonraki güncellemenin tetiği
            "quality": anchor_output.get("quality") or {},
        }
        (version_dir / "commentary.json").write_text(json.dumps(item, ensure_ascii=False, indent=2))
        link, temp = VERSIONS_DIR / "current", VERSIONS_DIR / f".current-{version}"
        os.symlink(version, temp)
        os.replace(temp, link)
        for old in sorted(p for p in VERSIONS_DIR.iterdir() if p.is_dir() and not p.is_symlink())[: -settings.keep_versions]:
            shutil.rmtree(old, ignore_errors=True)
        self._append_run(item)
        self._append_quality(item)
        return item

    def runs(self) -> list[dict]:
        """Metin üretim defteri (bütçe sayacı buradan okur)."""
        if not RUNS_CSV.exists():
            return []
        with open(RUNS_CSV, newline="") as handle:
            return list(csv.DictReader(handle))

    def version_dir(self, version: str):
        return VERSIONS_DIR / version

    def latest_audio(self):
        """Son sürümün MP3 yolu; ses henüz yoksa None."""
        link = VERSIONS_DIR / "current"
        if not link.exists():
            return None
        path = link.resolve() / NARRATION_FILE
        return path if path.exists() else None

    @staticmethod
    def _append_quality(item: dict) -> None:
        """Kalite defteri: tür, kelime sayısı, tekrar oranı, aynı açılışlar, düzeltme ve editör sonucu."""
        quality = item.get("quality") or {}
        path = RUNS_CSV.parent / QUALITY_CSV
        new = not path.exists()
        with open(path, "a", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=QUALITY_FIELDS)
            if new:
                writer.writeheader()
            writer.writerow({"version": item["version"], "edition": item.get("edition"), "run_mode": item.get("run_mode"), "words": quality.get("words"),
                             "repeat_ratio": quality.get("repeat_ratio"), "same_openers": " ".join(quality.get("same_openers") or []),
                             "compared_versions": quality.get("compared_versions"), "corrected": int(bool(quality.get("corrected"))), "editor": quality.get("editor")})

    @staticmethod
    def _append_run(item: dict) -> None:
        LEDGER_DIR.mkdir(parents=True, exist_ok=True)
        new = not RUNS_CSV.exists()
        usage = item.get("usage") or {}
        with open(RUNS_CSV, "a", newline="") as handle:
            writer = csv.writer(handle)
            if new:
                writer.writerow(["version", "run_mode", "trigger_reason", "price", "total_seconds", "input_tokens", "output_tokens", "models"])
            writer.writerow([item["version"], item["run_mode"], item["trigger"]["reason"], item["trigger"]["price"], item["durations_seconds"].get("total"),
                             sum(v.get("input_tokens", 0) for v in usage.values()), sum(v.get("output_tokens", 0) for v in usage.values()),
                             json.dumps({k: v.get("model") for k, v in usage.items()}, ensure_ascii=False)])


commentary_store = CommentaryStore()
