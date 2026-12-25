import { useEffect, useRef, useState, type ReactNode } from 'react';
import DataState from '../components/ui/DataState';
import { useLocation, useSearchParams } from 'react-router-dom';
import SiteFooter from '../components/SiteFooter';
import ErrorBoundary from '../components/ErrorBoundary';
import SiteNav from '../components/SiteNav';
import { AnalysisPresentation } from '../components/Collapsible';
import SegmentedControl from '../components/ui/SegmentedControl';
import DataTimestamp from '../components/ui/DataTimestamp';
import TabIcon from '../components/ui/TabIcon';
import { featureBySlug } from '../content/panel';
import { openLegal, PAGE_META } from '../content/site';
import { useDocumentMeta } from '../app/useDocumentMeta';
import BulletinSection from '../features/bulletin/BulletinSection';
import ChartSection from '../features/chart/ChartSection';
import CommentaryDock from '../features/commentary/CommentaryDock';
import { useDashboard } from '../features/dashboard/DashboardContext';
import PanelHeader from '../features/dashboard/PanelHeader';
import PanelIntro from '../features/dashboard/PanelIntro';
import OverviewInsights from '../features/dashboard/OverviewInsights';
import { showTabs, useHideOnScroll } from '../app/useHideOnScroll';
import { useFeatureFocus } from '../features/dashboard/useFeatureFocus';
import ForecastCards from '../features/forecast/ForecastCards';
import SeoContent from '../features/guides/SeoContent';
import ImpactSection from '../features/impact/ImpactSection';
import MomentumSection, { MomentumSummary } from '../features/momentum/MomentumSection';
import IndicatorsSection from '../features/indicators/IndicatorsSection';
import LoanSection from '../features/loan/LoanSection';
import PivotSection from '../features/pivots/PivotSection';
import PriceLadder from '../features/pivots/PriceLadder';
import ScorecardSection from '../features/scorecard/ScorecardSection';
import TrendSection from '../features/trend/TrendSection';
import ZiynetSection from '../features/ziynet/ZiynetSection';
import ZoneSection from '../features/zones/ZoneSection';
import { money } from '../lib/format';
import Button from '../components/ui/Button';

/* [anahtar, tam ad, mobil kısa ad]. Kısa ad alt çubukta 5 sekmeye 75 px düşerken
   tek satırda sığsın diye; erişilebilir ad her zaman tam ad (`aria-label`). */
const VIEWS = [
  ['overview', 'Genel bakış', 'Özet'], ['technical', 'Teknik analiz', 'Teknik'],
  ['model', 'Model', 'Model'], ['markets', 'Piyasalar', 'Piyasalar'], ['scenarios', 'Senaryolar', 'Senaryolar'],
] as const;
type View = typeof VIEWS[number][0];
const ANCHOR_VIEW: Record<string, View> = {
  'feature-tahmin': 'overview', 'feature-grafik': 'overview',
  'feature-trend': 'technical', 'feature-pivot': 'technical', 'feature-momentum': 'technical', 'feature-teknik': 'technical',
  'feature-karne': 'model', 'feature-katki': 'model',
  'feature-ziynet': 'markets', 'feature-bulten': 'markets', 'feature-tl': 'scenarios', 'feature-bolge': 'scenarios',
};
/** İçeriğin başının oturacağı yer: yapışkan menü (60) + sekme çubuğu + pay. Mobilde çubuk ekranın
 *  altında olduğu için yalnız menü + pay; çubuğun yeri ölçülür, kırılma noktası varsayılmaz. */
const panelOffset = (bar: HTMLElement): number => {
  const box = bar.getBoundingClientRect();
  return box.top > window.innerHeight / 2 ? 72 : 60 + box.height + 12;
};
const viewOf = (value: string | null): View | null => VIEWS.some(([key]) => key === value) ? value as View : null;
const Boundary = ({ children }: { children: ReactNode }) => <ErrorBoundary title="Bu analiz yüklenemedi">{children}</ErrorBoundary>;

function DashboardPage({ focus }: { focus?: string }) {
  const { status, scorecard, tech, pivotLadder, modelStatus, hasForecast, featuresDate, pivotPeriod, pivotMethod, horizonDays, setHorizonDays, forecast } = useDashboard();
  const feature = focus ? featureBySlug(focus) ?? null : null;
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const anchor = location.hash.slice(1);
  const active = viewOf(params.get('view')) ?? ANCHOR_VIEW[feature?.anchor ?? anchor] ?? 'overview';
  const [visited, setVisited] = useState<Set<View>>(() => new Set([active]));
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => { setVisited(old => old.has(active) ? old : new Set([...old, active])); }, [active]);
  useDocumentMeta(PAGE_META.home.title, PAGE_META.home.description, PAGE_META.home.path, !feature);
  useFeatureFocus(feature);
  useEffect(() => {
    if (!anchor || feature) return;
    const frame = requestAnimationFrame(() => document.getElementById(anchor === 'tahmin' ? 'feature-tahmin' : anchor)?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [anchor, active, feature]);
  /* Sekme kullanıcı eliyle değişince yeni içeriğin başı sekme çubuğunun hemen altına gelir. Sayfa aşağıdayken
     sekme değiştiren okuyucu yeni sekmenin ortasına ya da sonuna düşüyordu. İlk açılışta ve çapa/panel
     adresiyle gelindiğinde çalışmaz; onların kendi kaydırması var. `focusPanel`: tıklamada odak içeriğe
     geçer, ok tuşlarında sekmede kalır (klavye kullanıcısı sekmeler arasında gezinmeye devam edebilsin). */
  useHideOnScroll();
  const pendingTop = useRef<{ focusPanel: boolean } | null>(null);
  const alignPanel = (view: View, focusPanel: boolean) => requestAnimationFrame(() => {
    const node = document.getElementById(`workspace-${view}`);
    const bar = tabs.current;
    if (!node || !bar) return;
    showTabs(1200);
    const gap = () => node.getBoundingClientRect().top - panelOffset(bar);
    const top = gap();
    const target = Math.max(0, window.scrollY + top);
    if (Math.abs(top) > 4) {
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'auto' });
    }
    if (focusPanel) node.focus({ preventScroll: true });
    /* İlk kez açılan sekmenin içeriği bağlanırken yerleşim kayıyor (375 px'te ölçüldü: 21 px). Hareket
       bitince bir kez daha hizalanır; okuyucu bu arada kendisi kaydırdıysa yerine dokunulmaz. */
    window.setTimeout(() => {
      if (!node.getClientRects().length || Math.abs(window.scrollY - target) > 40) return;
      const rest = gap();
      if (Math.abs(rest) > 4) window.scrollBy({ top: rest, behavior: 'auto' });
    }, 650);
  });
  const select = (next: View, focusPanel = true) => {
    if (next === active) { alignPanel(next, focusPanel); return; }   // açık sekmeye yeniden basmak da başa döndürür
    pendingTop.current = { focusPanel };
    setParams({ view: next }, { preventScrollReset: true });
  };
  useEffect(() => {
    const pending = pendingTop.current;
    if (!pending) return;
    pendingTop.current = null;
    const frame = alignPanel(active, pending.focusPanel);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  const panel = (view: View, children: ReactNode) => <div key={view} id={`workspace-${view}`} role="tabpanel" aria-labelledby={`tab-${view}`} hidden={active !== view} tabIndex={0} className="workspace-panel">
    {(visited.has(view) || active === view) && children}
  </div>;
  const nearDown = pivotLadder?.items.find(item => item.name === pivotLadder.nearestDown);
  const nearUp = pivotLadder?.items.find(item => item.name === pivotLadder.nearestUp);
  const pivot = pivotLadder?.items.find(item => item.name === 'P');
  const modelReady = hasForecast && modelStatus !== 'fallback';

  return <main className="app terminal-app">
    <SiteNav/>
    <PanelHeader demoted={!!feature?.sections?.length}/>
    <div id="icerik" className="workspace-tabs" role="tablist" aria-label="Analiz alanları" tabIndex={-1} ref={tabs} onFocus={() => showTabs()}>
      {VIEWS.map(([key, label, short], index) => <Button variant="bare" key={key} role="tab" id={`tab-${key}`}
        aria-controls={`workspace-${key}`} aria-selected={active === key} tabIndex={active === key ? 0 : -1} aria-label={label}
        onClick={() => select(key)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? VIEWS.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + VIEWS.length) % VIEWS.length;
          select(VIEWS[next][0], false); tabs.current?.querySelectorAll('button')[next]?.focus();
        }}><TabIcon name={key}/>
        <span className="tab-label tab-label-full" aria-hidden="true">{label}</span><span className="tab-label tab-label-short" aria-hidden="true">{short}</span></Button>)}
    </div>
    <AnalysisPresentation.Provider value="section">
      {panel('overview', <>
        <div className="overview-workspace">
          <div className="model-surface">
            <Boundary><ForecastCards/></Boundary>
            <Boundary><ChartSection/></Boundary>
          </div>
          <aside className="overview-rail" aria-label="Seviyeler ve momentum">
            <section className="rail-section" aria-labelledby="rail-levels-title">
              <div className="rail-heading"><div><span className="section-kicker">Fiyatın konumu</span><h2 id="rail-levels-title">Destek & direnç</h2></div><Button variant="icon" onClick={() => select('technical')} aria-label="Tüm teknik analizleri aç">↗</Button></div>
              <dl className="nearest-levels"><div><dt>↓ İlk destek</dt><dd>{nearDown ? money(nearDown.value) : '—'}</dd></div><div><dt>↑ İlk direnç</dt><dd>{nearUp ? money(nearUp.value) : '—'}</dd></div></dl>
              <Boundary><PriceLadder ladder={pivotLadder} loading={!!status.busy}/></Boundary>
              <p className="rail-note">{pivot && pivotLadder ? `Fiyat pivotun ${pivotLadder.price >= pivot.value ? 'üzerinde' : 'altında'}.` : ''} {pivotPeriod === 'weekly' ? 'Haftalık' : 'Aylık'} · {pivotMethod === 'fib' ? 'Fibonacci' : 'Klasik'}</p>
            </section>
            <Boundary><MomentumSummary onOpen={() => select('technical')}/></Boundary>
          </aside>
        </div>
        <Boundary><OverviewInsights onModel={() => select('model')}/></Boundary>
      </>)}
      {panel('technical', <div className="analysis-stack">
        <div className="workspace-heading"><div><span className="section-kicker">Piyasanın yapısı</span><h2>Trend, seviyeler ve momentum</h2></div><DataTimestamp time={featuresDate} staleAfterMs={7 * 86400000}/></div>
        <Boundary><TrendSection/></Boundary>
        <div className="analysis-columns"><Boundary><PivotSection focus={focus}/></Boundary><Boundary><MomentumSection focus={focus}/></Boundary></div>
        {tech ? <Boundary><IndicatorsSection focus={focus}/></Boundary> : <DataState variant="block" loading={!!status.busy} label="Fiyat geçmişi bekleniyor">Teknik göstergeler için fiyat geçmişine ulaşılamıyor.</DataState>}
      </div>)}
      {panel('model', <div className="analysis-stack">
        <div className="workspace-heading"><div><span className="section-kicker">Model araştırması</span><h2>Tahminin dayanakları ve performansı</h2></div><SegmentedControl label="Model analizi vadesi" value={horizonDays} onChange={setHorizonDays} options={forecast.horizons.map(value => ({ value, label: `${value} gün` }))}/></div>
        <Boundary><ImpactSection focus={focus}/></Boundary>
        {scorecard ? <Boundary><ScorecardSection focus={focus}/></Boundary> : <DataState variant="block" loading={!!status.busy} label="Model karnesi bekleniyor">Model karnesi servise ulaşılamadığı için gösterilemiyor.</DataState>}
      </div>)}
      {panel('markets', <div className="analysis-stack">
        <div className="workspace-heading"><div><span className="section-kicker">Piyasa takibi</span><h2>Ziynet fiyatları ve makro gelişmeler</h2></div></div>
        <Boundary><ZiynetSection/></Boundary><Boundary><BulletinSection focus={focus}/></Boundary>
      </div>)}
      {panel('scenarios', <div className="analysis-stack">
        <div className="workspace-heading"><div><span className="section-kicker">Varsayımları incele</span><h2>Getiri ve risk senaryoları</h2><p>Seçili model vadesini, kur ve finansman varsayımlarıyla birlikte değerlendirin.</p></div><SegmentedControl label="Senaryo vadesi" value={horizonDays} onChange={setHorizonDays} options={forecast.horizons.map(value => ({ value, label: `${value} gün` }))}/></div>
        <Boundary><LoanSection focus={focus}/></Boundary><Boundary><ZoneSection focus={focus}/></Boundary>
      </div>)}
    </AnalysisPresentation.Provider>
    <div className="terminal-status"><span><i className={modelReady ? 'ready' : ''} aria-hidden="true"/>{modelReady ? 'Model bağlantısı açık' : modelStatus === 'fallback' ? 'Model servisi çevrimdışı' : 'Model bekleniyor'}</span><span>XAU/USD · 7 / 14 / 30 günlük model</span><Button variant="link" className="link-btn" onClick={openLegal}>İstatistiksel senaryo · yatırım tavsiyesi değildir</Button></div>
    {feature?.sections?.length ? <PanelIntro feature={feature}/> : null}
    <SeoContent/>
    <Boundary><CommentaryDock/></Boundary>
    <SiteFooter/>
  </main>;
}

export default DashboardPage;
