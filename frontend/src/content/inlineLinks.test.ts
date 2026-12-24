import { describe, expect, it } from 'vitest';
// @ts-expect-error — .mjs modülü; tipleri scripts/inline-links.d.ts içinde
import { inlineLinks, parseInline, plainInline } from '../../scripts/inline-links.mjs';
import articles from '../data/seo-articles.json';
import { SITE_ROUTES } from '../app/routes';
import type { SeoArticle } from './types';

type InlineLink = { text: string; href: string };
const ALL = articles as SeoArticle[];
const links = (text: string) => inlineLinks(text) as InlineLink[];

describe('metin içi bağlantı ayrıştırıcısı', () => {
  it('düz metni tek parça bırakır', () => {
    expect(parseInline('Bağlantısız cümle.')).toEqual(['Bağlantısız cümle.']);
  });

  it('bağlantıyı çevresindeki metinle birlikte ayırır', () => {
    expect(parseInline('Önce [reel faiz](/rehber/reel-faiz-altin-iliskisi) gelir.')).toEqual([
      'Önce ', { text: 'reel faiz', href: '/rehber/reel-faiz-altin-iliskisi' }, ' gelir.']);
  });

  it('site dışı adresi bağlantıya çevirmez', () => {
    const text = 'Şuna [bak](https://example.com) ve [buna](javascript:alert(1)).';
    expect(links(text)).toEqual([]);
    expect(plainInline(text)).toBe(text);
  });

  it('düz metin işaretlemeyi atar, görünen metni korur', () => {
    expect(plainInline('Bir [troy ons](/rehber/ons-gram-altin-hesaplama) altın.')).toBe('Bir troy ons altın.');
  });
});

describe('rehberlerdeki metin içi bağlantılar', () => {
  const paths = new Set(SITE_ROUTES.map(route => route.path));
  const paragraphs = ALL.flatMap(article => article.sections.flatMap(section =>
    section.paragraphs.map(text => ({ id: article.id, text }))));

  it('her bağlantı var olan bir sayfaya gider', () => {
    const broken = paragraphs.flatMap(({ id, text }) => links(text).filter(link => !paths.has(link.href)).map(link => `${id} → ${link.href}`));
    expect(broken).toEqual([]);
  });

  it('hiçbir rehber kendine bağlanmaz', () => {
    const self = paragraphs.filter(({ id, text }) => links(text).some(link => link.href === `/rehber/${id}`)).map(item => item.id);
    expect(self).toEqual([]);
  });

  it('paragraf başına en çok bir, rehber başına en çok dört bağlantı vardır', () => {
    expect(paragraphs.filter(({ text }) => links(text).length > 1)).toEqual([]);
    const perArticle = ALL.map(article => [article.id, article.sections.flatMap(s => s.paragraphs).flatMap(links).length] as const);
    expect(perArticle.filter(([, count]) => count > 4)).toEqual([]);
  });

  it('aynı rehber aynı hedefe iki kez bağlanmaz', () => {
    const repeated = ALL.filter(article => {
      const hrefs = article.sections.flatMap(s => s.paragraphs).flatMap(links).map(link => link.href);
      return new Set(hrefs).size !== hrefs.length;
    }).map(article => article.id);
    expect(repeated).toEqual([]);
  });

  /* İşaretleme yalnız bölüm paragraflarında ayrıştırılır. Özet, giriş, SSS, liste ve tablo düz
     basılır; oraya yazılan bağlantı ekranda köşeli parantez olarak çıkar (SSS ayrıca şemaya girer). */
  it('işaretleme paragraf dışındaki alanlara sızmaz', () => {
    const leaked = ALL.filter(article => {
      const { sections, ...rest } = article;
      const other = [JSON.stringify(rest), ...sections.map(s => JSON.stringify([s.heading, s.list, s.table]))].join(' ');
      return other.includes('](/');
    }).map(article => article.id);
    expect(leaked).toEqual([]);
  });

  it('ayrıştırıcının tanımadığı yarım işaretleme kalmaz', () => {
    const stray = paragraphs.filter(({ text }) => /\]\(|\[[^\]]*$/.test(plainInline(text))).map(item => item.id);
    expect(stray).toEqual([]);
  });
});
