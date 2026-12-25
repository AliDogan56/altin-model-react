import { commentaryApi } from '../config';

/**
 * Yorum servisi (`/commentary-service/v1/commentary/latest`): masanın son Türkçe
 * yorumu. Uç üretim tetiklemez, diskten okur; ilk üretimden önce **404** döner ve
 * bu bir arıza değil "hazırlanıyor" durumudur. Sayılar ve model adları (`usage`)
 * arayüze taşınmaz; üçüncü taraf adları `content/commentary.ts` sözlüğüyle çevrilir.
 */
export type CommentarySection = { id: string; title: string; text: string };
export type CommentaryLive = {
  price: number; source: string; timeUtc: string | null;
  changeVsFixPct: number | null; changeVsFixUsd: number | null; changeVsPrevClosePct: number | null;
};
/** Bülten türü: sabah bülteni, kısa gün içi güncelleme ya da gün sonu özeti (servisin `edition_policy`'si). */
export type CommentaryEdition = 'bulten' | 'guncelleme' | 'kapanis';
/** Kısa güncellemenin altında gösterilen son tam metin. */
export type CommentaryBase = { version: string; generatedAt: string; editionLabel: string; headline: string; summary: string; sections: CommentarySection[] };
export type Commentary = {
  version: string; asOf: string; generatedAt: string; ageSeconds: number | null; runMode: string; triggerReason: string | null;
  edition: CommentaryEdition; editionLabel: string; base: CommentaryBase | null;
  live: CommentaryLive | null; officialFix: { date: string; price: number } | null;
  title: string; headline: string; summary: string; sections: CommentarySection[]; disclaimer: string;
  narration: Narration | null;
};
/** Sunucuda üretilmiş anlatıcı sesi; bölüm zamanları karakter oranıyla tahmin (`estimated`). */
export type NarrationSegment = { id: string; start: number; end: number };
export type Narration = { voice: string; durationSeconds: number; segments: NarrationSegment[]; estimated: boolean };

export type CommentaryResult = { kind: 'ready'; data: Commentary; etag: string | null } | { kind: 'pending' } | { kind: 'unchanged' };

const str = (v: unknown): string | null => typeof v === 'string' ? v : null;
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const obj = (v: unknown): Record<string, unknown> | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

const parseSections = (raw: unknown): CommentarySection[] => {
  const sections: CommentarySection[] = [];
  if (Array.isArray(raw)) for (const item of raw) {
    const s = obj(item); const id = s && str(s.id), t = s && str(s.title), text = s && str(s.text);
    if (id && t && text) sections.push({ id, title: t, text });
  }
  return sections;
};

/** Temel bülten isteğe bağlıdır; bozuksa yorumun kendisi yine gösterilir. */
const parseBase = (raw: unknown): CommentaryBase | null => {
  const b = obj(raw); if (!b) return null;
  const version = str(b.version), headline = str(b.headline), summary = str(b.summary);
  const sections = parseSections(b.sections);
  if (!version || !headline || !summary || !sections.length) return null;
  return { version, generatedAt: str(b.generated_at) ?? '', editionLabel: str(b.edition_label) ?? '', headline, summary, sections };
};

const EDITIONS: readonly CommentaryEdition[] = ['bulten', 'guncelleme', 'kapanis'];

/** Bozuk şema `null`: yarım bir yorum basmaktansa düğme "hazırlanıyor" der. */
export const parseCommentary = (raw: unknown): Commentary | null => {
  const d = obj(raw); if (!d) return null;
  const version = str(d.version), title = str(d.title), headline = str(d.headline), summary = str(d.summary), disclaimer = str(d.disclaimer);
  if (!version || !title || !headline || !summary || !disclaimer || !Array.isArray(d.sections)) return null;
  const sections = parseSections(d.sections);
  if (!sections.length) return null;
  const edition = EDITIONS.find(e => e === d.edition) ?? 'bulten';
  const l = obj(d.live); const price = l && num(l.price);
  const fix = obj(d.official_fix); const fixDate = fix && str(fix.date), fixPrice = fix && num(fix.price);
  const trigger = obj(d.trigger);
  const n = obj(d.narration); const duration = n && num(n.duration_seconds);
  const segments: NarrationSegment[] = [];
  if (n && Array.isArray(n.segments)) for (const raw of n.segments) {
    const s = obj(raw); const id = s && str(s.id), start = s && num(s.start), end = s && num(s.end);
    if (id && start != null && end != null) segments.push({ id, start, end });
  }
  const narration: Narration | null = n && duration != null && duration > 0
    ? { voice: str(n.voice) ?? '', durationSeconds: duration, segments, estimated: n.estimated !== false } : null;
  return {
    version, asOf: str(d.as_of) ?? '', generatedAt: str(d.generated_at) ?? '', ageSeconds: num(d.age_seconds), runMode: str(d.run_mode) ?? '',
    triggerReason: trigger ? str(trigger.reason) : null,
    edition, editionLabel: str(d.edition_label) ?? '', base: edition === 'guncelleme' ? parseBase(d.base) : null,
    live: l && price != null ? { price, source: str(l.source) ?? '', timeUtc: str(l.time_utc), changeVsFixPct: num(l.change_vs_fix_pct),
      changeVsFixUsd: num(l.change_vs_fix_usd), changeVsPrevClosePct: num(l.change_vs_prev_close_pct) } : null,
    officialFix: fixDate && fixPrice != null ? { date: fixDate, price: fixPrice } : null,
    title, headline, summary, sections, disclaimer, narration,
  };
};

/** Sürüm sorguda: aynı adres yeni yorumda değişsin, tarayıcı eskisini önbellekten çalmasın. */
export const commentaryAudioUrl = (version: string): string =>
  `${commentaryApi()}/v1/commentary/latest/audio?v=${encodeURIComponent(version)}`;

/** `etag` verilirse sunucu değişmemiş yorum için 304 döner (sıfır gövde); yoklama bu yüzden ucuz. */
export const fetchCommentary = async (signal?: AbortSignal, etag?: string | null): Promise<CommentaryResult> => {
  const headers: Record<string, string> = etag ? { 'If-None-Match': etag } : {};
  const r = await fetch(`${commentaryApi()}/v1/commentary/latest`, { signal, headers });
  if (r.status === 304) return { kind: 'unchanged' };
  if (r.status === 404) return { kind: 'pending' };
  if (!r.ok) throw new Error(`commentary: ${r.status}`);
  const data = parseCommentary(await r.json());
  return data ? { kind: 'ready', data, etag: r.headers.get('etag') } : { kind: 'pending' };
};
