import { useMinVisible } from '../../app/useMinVisible';
import DataState from '../../components/ui/DataState';
import { useGrace } from '../../app/useGrace';
import Collapsible from '../../components/Collapsible';
import SegmentedControl from '../../components/ui/SegmentedControl';
import { PANEL_FEATURES, featureBy } from '../../content/panel';
import { HORIZON_LABELS } from '../../content/site';
import { pct, pct2, tryAmount, tryMoney, tryPrice } from '../../lib/format';
import { useDashboard } from '../dashboard/DashboardContext';
import Disclosure from '../../components/ui/Disclosure';
import Field from '../../components/ui/Field';

function LoanSection({ focus }: { focus?: string }) {
  const {
    horizonDays, setHorizonDays, loanAmount, setLoanAmount, loanRate, setLoanRate,
    futureUsdTry, setFutureUsdTry, loan, costs, forecast, confident, modelStatus, hasForecast,
  } = useDashboard();

  const index = Math.max(0, forecast.horizons.indexOf(loan.days));
  const hasView = confident[index] !== false;
  const busy = useMinVisible(modelStatus === 'loading');
  const grace = useGrace();
  const ready = hasForecast && modelStatus !== 'fallback' && hasView;

  return (
    <Collapsible id="loan" anchor="feature-tl"
      openByDefault={focus === PANEL_FEATURES.find(f => f.anchor === 'feature-tl')?.slug}
      title={featureBy('feature-tl').title} hint={featureBy('feature-tl').summary}
      summary={`${loan.days} gün`}>
      <section className="panel block loan-break-even" aria-labelledby="finance-comparison-title">
        <div className="loan-head">
          <div>
            <span className="eyebrow">Varsayımsal karşılaştırma</span>
            <h2 id="finance-comparison-title">Altının TL getirisi ve finansman maliyeti</h2>
            <p>Modelin <b>{loan.days} günlük</b> ons senaryosu, canlı USD/TL kuru ve vade sonu kur
              varsayımıyla TL getirisine çevrilir; aynı sürenin finansman maliyetiyle karşılaştırılır.</p>
          </div>
          {/* Vade modelin ufkuyla aynı: 3/6/9 ay sunuluyordu ve 30 günlük tahmin
              9 katına kadar üstel olarak uzatılıyordu. */}
          <SegmentedControl label="Senaryo vadesi" value={horizonDays} onChange={setHorizonDays}
            options={forecast.horizons.map(n => ({ value: n, label: HORIZON_LABELS[n] ?? `${n} Gün` }))}/>
        </div>

        <div className="loan-inputs">
          <Field label="Karşılaştırma tutarı (TL)" type="text" inputMode="numeric" autoComplete="off" value={tryAmount(loanAmount)}
            onChange={e => setLoanAmount(Number(e.target.value.replace(/\D/g, '')) || 0)}/>
          <Field label="Aylık finansman maliyeti (%)" type="number" min="0" step="0.01" value={loanRate}
            onChange={e => setLoanRate(+e.target.value)}/>
          <div><span>Canlı USD/TL</span>
            <b>{costs.currentFx ? tryPrice(costs.currentFx) : <DataState variant="value" loading={grace} label="Canlı kur bekleniyor"/>}</b></div>
          <Field label="Vade sonu USD/TL varsayımı" type="number" min="0" step="0.01" placeholder={costs.currentFx ? String(costs.currentFx) : ''}
            value={futureUsdTry || ''} onChange={e => setFutureUsdTry(+e.target.value)}/>
          <div><span>{loan.days} günlük finansman maliyeti</span>
            <b>{tryMoney(costs.total)}<em> · {pct(costs.costRate)}</em></b></div>
        </div>

        {!ready
          ? <DataState variant="block" loading={busy} label="Model sonucu bekleniyor">{modelStatus !== 'live'
              ? 'Model servisine ulaşılamıyor; altın getirisi ve finansman karşılaştırması gösterilmiyor.'
              : `Model ${loan.days} günlük vadede yön bildirmiyor; bu vade için karşılaştırma üretilmez.`}</DataState>
          : <>
            {modelStatus === 'loading' && <p className="model-update" role="status">Önceki model sonucuyla hesaplanan karşılaştırma gösteriliyor · güncelleniyor…</p>}
            <div className="loan-results">{costs.results.map(s =>
              <article className={`loan-result ${s.tone}`} key={s.label}>
                <span>{s.label} · Ons {pct(s.onsReturn)} · TL {pct(s.tlReturn)}</span>
                <strong className={s.net >= 0 ? 'positive' : 'negative'}>
                  {s.net >= 0 ? '+' : ''}{tryMoney(s.net)}</strong>
                <small>{loan.days} gün sonunda TL kazancı eksi finansman maliyeti</small>
              </article>)}
            </div>

            <Disclosure className="break-even-details" summary="Teorik başa baş oranlarını göster">
              <div className="loan-scenarios">{costs.results.map(s =>
                <article className={`loan-scenario ${s.tone} ${s.monthly == null ? 'none' : ''}`} key={s.label}>
                  <span>{s.label}</span>
                  <strong>{s.monthly == null ? 'Başa baş yok'
                    : pct2(s.monthly)}</strong>
                  <small>{s.monthly == null
                    ? 'Bu senaryoda altın TL bazında kazandırmıyor; hiçbir finansman maliyeti karşılanmaz.'
                    : 'Bu senaryoyu karşılayan azami aylık maliyet'}</small>
                </article>)}
              </div>
            </Disclosure>

            <div className="loan-note">Başlangıçta canlı USD/TL satış kuru kullanılır. Vade sonu kur alanı
              boşsa kurun değişmediği varsayılır; bu durumda TL getirisi ons getirisine eşit çıkar.
              Makas, vergi, sigorta ve diğer masraflar dahil değildir. Senaryolar modelin
              {' '}{loan.days} günlük ufkundan gelir; daha uzun vadeye uzatılmaz.</div>
          </>}
      </section>
    </Collapsible>
  );
}

export default LoanSection;
