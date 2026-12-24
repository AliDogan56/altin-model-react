import panelFeatures from '../data/panel-features.json';
import type { PanelFeature } from './types';

export const PANEL_FEATURES = panelFeatures as PanelFeature[];

/** Kendi anlatısı olan, yani dizine açık panel sayfaları (bkz. `PanelFeature.sections`).
 *  Altbilgi yalnız bunlara bağlanır: menüdeki panel bağlantıları menü açılana kadar
 *  DOM'da yoktur, dolayısıyla Google'ın işlediği sayfada bu sayfalara giden tek
 *  kalıcı bağlantı altbilgidedir. Ölçüldü (24 Aralık 2026): `/panel` dizinine ön
 *  render edilmiş hiçbir sayfadan bağlantı yoktu, pivot sayfasına 3 sayfadan vardı. */
export const INDEXED_PANEL_FEATURES = PANEL_FEATURES.filter(f => f.sections?.length);

/** Bağlantı metni: başlığın iki noktadan önceki kısmı ("Ons Altın Pivot Seviyeleri"). */
export const shortPanelTitle = (feature: PanelFeature): string => feature.title.split(':')[0].trim();

/** Panel başlıkları özellik sayfalarıyla aynı metinden gelir: hem tutarlılık için
 *  hem de anahtar kelimelerin anasayfada da geçmesi için. */
export const featureBy = (anchor: string): PanelFeature => PANEL_FEATURES.find(f => f.anchor === anchor)!;

export const featureBySlug = (slug: string): PanelFeature | undefined =>
  PANEL_FEATURES.find(f => f.slug === slug);
