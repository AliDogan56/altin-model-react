/**
 * Rehber paragraflarındaki metin içi bağlantılar: `[görünen metin](/site-içi-yol)`.
 *
 * Tek kaynak burasıdır; hem React (`ArticlePage`) hem ön render
 * (`generate-seo-pages.mjs`) aynı ayrıştırıcıyı kullanır, böylece Google'ın
 * gördüğü HTML ile hidrasyondan sonraki sayfa aynı bağlantıları taşır.
 * Yalnız site içi yollar kabul edilir (`/` ile başlar); başka her şey düz metin kalır.
 */
const INLINE_LINK = /\[([^\[\]]+)\]\((\/[a-z0-9/-]*)\)/g;

/** @returns {(string | {text: string, href: string})[]} */
export const parseInline = text => {
  const parts = [];
  let last = 0;
  for (const match of String(text).matchAll(INLINE_LINK)) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push({ text: match[1], href: match[2] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
};

/** Bağlantı işaretlemesi atılmış düz metin (kelime sayımı, şema gibi yerler için). */
export const plainInline = text => parseInline(text).map(part => typeof part === 'string' ? part : part.text).join('');

export const inlineLinks = text => parseInline(text).filter(part => typeof part !== 'string');
