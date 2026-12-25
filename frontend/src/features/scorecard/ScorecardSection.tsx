import Collapsible from '../../components/Collapsible';
import DataState from '../../components/ui/DataState';
import InfoTooltip from '../../components/ui/InfoTooltip';
import { PANEL_FEATURES, featureBy } from '../../content/panel';
import { num, pct, pct2, signedPct } from '../../lib/format';
import { useDashboard } from '../dashboard/DashboardContext';
import Disclosure from '../../components/ui/Disclosure';
import DataTable from '../../components/ui/DataTable';
import TextLink from '../../components/ui/TextLink';

function MetricHeader({ label, explanation }: { label: string; explanation: string }) {
  return <span className="evaluation-column-label">{label}
    <InfoTooltip label={label}>{explanation}</InfoTooltip>
  </span>;
}

/**
 * Modelin karnesi. Değerler servisin purge'lü walk-forward ölçümlerinden gelir:
 * her ufuk, eğitimde hiç görmediği 500'den fazla günde değerlendirilmiştir.
 */
function ScorecardSection({ focus }: { focus?: string }) {
  const { scorecard } = useDashboard();
  return (
    <Collapsible id="score" anchor="feature-karne"
      openByDefault={focus === PANEL_FEATURES.find(f => f.anchor === 'feature-karne')?.slug}
      title="Tahmin performansı" hint={featureBy('feature-karne').summary}
      summary={scorecard ? `${scorecard.measuredDays} katman dışı gözlem` : 'Ölçümler bekleniyor'}>
      <section className="panel block terminal-evaluation" aria-labelledby="score-title">
        <div className="analysis-heading"><div>
          <span className="analysis-kicker">Model değerlendirmesi</span>
          <h2 id="score-title">Tahmin performansı</h2>
        </div><span className="analysis-tag">Walk-forward test</span></div>
        {!scorecard ? <DataState variant="block">Aktif modelin değerlendirme verilerine şu anda ulaşılamıyor.</DataState> : <>
          <p className="analysis-intro">
            Her vade, ilgili eğitim katında görülmeyen tarihlerde ölçüldü.
            Metrikler geçmiş test sonuçlarıdır; güncel tahminin doğruluk olasılığı değildir.
          </p>
          <DataTable className="evaluation-table">
            <caption className="evaluation-caption">Vade başına katman dışı model ölçümleri. MAE getiri yüzdesi cinsindendir.</caption>
            <thead><tr>
              <th scope="col">Vade</th>
              <th scope="col"><MetricHeader label="MAE" explanation="Ortalama mutlak getiri hatası. Düşük değer daha az hata demektir. Servis bu metriği dolar değil, getiri oranı olarak sağlar."/></th>
              <th scope="col"><MetricHeader label="Yön isabeti" explanation="Yayınlanan, sıfır olmayan görüşlerde yön eşleşmesi. Yeni ölçümde görüş yok günleri dışarıda tutulur; yön örneklemi toplam test gününden farklı olabilir."/></th>
              <th scope="col"><MetricHeader label="Baseline'a göre" explanation="1 − model hatası / fiyat değişmez referans hatası. Yeni ölçüm mutlak hata (MAE), eski ölçüm karesel hata (MSE) kullanır; türü satırda belirtilir. Pozitif daha iyi, negatif daha zayıf sonucu belirtir."/></th>
              <th scope="col"><MetricHeader label="Test örneği" explanation="Modelin ilgili eğitim katında görmediği ve test edilen gözlem sayısı (n)."/></th>
            </tr></thead>
            <tbody>{scorecard.rows.map(row => (
              <tr key={row.horizon}>
                <th scope="row"><b>{row.horizon} gün</b><span className={`evaluation-status ${row.confident ? 'active' : ''}`}>{row.confident ? 'Görüş üretiyor' : 'Görüş yok'}</span></th>
                <td><span className="evaluation-mobile-label">MAE</span><b>{pct2(row.mae)}</b></td>
                <td><span className="evaluation-mobile-label">Yön isabeti</span><b>{row.direction == null ? '—' : pct(row.direction)}</b>{row.activeFraction != null && <small>Görüş oranı {pct(row.activeFraction)} / {row.oofRows} test günü{row.directionalRows != null ? ` · ${row.directionalRows} yön örneği` : ''}</small>}</td>
                <td><span className="evaluation-mobile-label">Baseline'a göre</span><b className={row.skill > 0 ? 'positive' : row.skill < 0 ? 'negative' : undefined}>{signedPct(row.skill)}</b><small>{row.skillBasis} bazlı</small></td>
                <td><span className="evaluation-mobile-label">Test örneği</span><b>{num(row.oofRows)} <small>gözlem</small></b></td>
              </tr>
            ))}</tbody>
          </DataTable>
          <Disclosure className="analysis-method evaluation-mobile-method" summary="Metrikler nasıl okunur?">
            <p><b>MAE:</b> ortalama mutlak getiri hatasıdır; düşük olması daha iyidir. Dolar cinsinden değildir.</p>
            <p><b>Yön isabeti:</b> yeni ölçümde yalnız görüş verilen, sıfır olmayan getirilerde hesaplanır; görüş oranı yanında okunmalıdır.</p>
            <p><b>Baseline'a göre:</b> 1 − model hatası / fiyat değişmez hatası. Satırdaki MAE veya MSE türü aynı olmayan skorlar doğrudan karşılaştırılamaz.</p>
            <p><b>Test örneği:</b> ilgili eğitim katında görülmeden değerlendirilen gözlem sayısıdır.</p>
          </Disclosure>
          <p className="analysis-note">“Görüş yok”, ilgili vadede model ağırlığının tahmin yayımlamak için yeterli olmadığı anlamına gelir. Bu ağırlık bir güven yüzdesi değildir.</p>
          {scorecard.rows.some(row => !row.evaluationVersion) && <p className="analysis-note">Eski OOF ölçümü bulunan vadelerde bağımsız kalibrasyon doğrulanmadı; bu sonuçlar yeni dış-test ölçümüyle eşdeğer değildir.</p>}
          <p className="analysis-note"><TextLink to="/karne">Karnenin tam sayfası: nasıl ölçüyoruz, neyi söylemez</TextLink></p>
          <p className="evaluation-version">Aktif model <code>{scorecard.version || 'bilinmiyor'}</code></p>
        </>}
      </section>
    </Collapsible>
  );
}

export default ScorecardSection;
