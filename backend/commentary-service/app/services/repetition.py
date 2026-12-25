"""Tekrar kapısı (saf): yeni metin önceki sürümlerle ne kadar aynı kalıpta.

İki ölçü, ikisi de sayılar maskelenerek (fiyat değişse de kalıp aynıysa tekrar sayılır):
- `repeat_ratio`: yeni metnin dört kelimelik dizilerinin kaçta kaçı önceki sürümlerde de geçiyor
- `same_openers`: hangi bölümler önceki sürümlerdeki bir bölümle aynı cümleyle açılıyor
Zorunlu kapanış cümlesi ("Bu bir yatırım tavsiyesi değildir.") ölçüye girmez.
Kapı yalnız düzeltme ister; düzeltme turundan sonra oran yüksek kalsa da metin yayımlanır (tekrar bir doğruluk
hatası değildir), oran kalite defterine yazılır.
"""
from __future__ import annotations

import re

from .edition_memory import first_sentence

SHINGLE = 4
FIXED_SENTENCES = ("bu bir yatırım tavsiyesi değildir",)
_NUMBER_RX = re.compile(r"\d[\d.,:]*")
_WORD_RX = re.compile(r"[^\W_]+|#", re.UNICODE)


def _lower_tr(text: str) -> str:
    return text.replace("İ", "i").replace("I", "ı").lower()


def normalize(text: str) -> str:
    text = _lower_tr(text or "")
    for fixed in FIXED_SENTENCES:
        text = text.replace(fixed, " ")
    return " ".join(_WORD_RX.findall(_NUMBER_RX.sub("#", text)))


def shingles(text: str, n: int = SHINGLE) -> set[tuple[str, ...]]:
    words = normalize(text).split()
    return {tuple(words[i:i + n]) for i in range(len(words) - n + 1)}


def item_text(item: dict) -> str:
    return " ".join([str(item.get("headline", "")), str(item.get("summary", ""))] + [str(s.get("text", "")) for s in item.get("sections") or []])


def repeat_ratio(text: str, previous_texts: list[str]) -> float:
    new = shingles(text)
    if not new or not previous_texts:
        return 0.0
    old = set().union(*(shingles(t) for t in previous_texts))
    return round(len(new & old) / len(new), 3)


OPENER_MIN_WORDS = 4   # "İyi günler." gibi selam açılış sayılmaz; ilk dolu cümleye bakılır


def opener(text: str) -> str:
    rest = (text or "").strip()
    while rest:
        sentence = first_sentence(rest)
        norm = normalize(sentence)
        if len(norm.split()) >= OPENER_MIN_WORDS:
            return norm
        rest = rest[len(sentence):].strip()
    return ""


def same_openers(sections: list[dict], previous_items: list[dict]) -> list[str]:
    old = {opener(s.get("text", "")) for item in previous_items for s in item.get("sections") or []}
    old.discard("")
    return [s["id"] for s in sections if opener(s.get("text", "")) in old]


def measure(item: dict, previous_items: list[dict]) -> dict:
    return {"repeat_ratio": repeat_ratio(item_text(item), [item_text(p) for p in previous_items]),
            "same_openers": same_openers(item.get("sections") or [], previous_items)}


def repetition_problems(metrics: dict, max_ratio: float) -> list[str]:
    out = []
    if metrics["same_openers"]:
        out.append("şu bölümler önceki sürümle aynı cümleyle açılıyor: " + ", ".join(metrics["same_openers"]) + "; her birine farklı bir açılış yaz")
    if max_ratio and metrics["repeat_ratio"] > max_ratio:
        out.append(f"metnin yüzde {metrics['repeat_ratio'] * 100:.0f} kadarı önceki sürümlerle aynı kalıplarda (sınır yüzde {max_ratio * 100:.0f}); "
                   "cümleleri yeniden kur, bağlaçları ve geçişleri değiştir, aynı hikâyeyi aynı sırayla anlatma")
    return out
