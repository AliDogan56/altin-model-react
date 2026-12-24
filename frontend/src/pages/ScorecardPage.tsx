import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentMeta } from '../app/useDocumentMeta';
import SiteFooter from '../components/SiteFooter';
import SiteNav from '../components/SiteNav';
import Hallmark from '../components/ui/Hallmark';
import { KARNE_KICKER, KARNE_MARKS_NOTE, KARNE_PAGE as P, KARNE_PATH, KARNE_SNAPSHOT, KARNE_WEIGHT_LABEL, hasView, karneCells, karneFromScorecard, type KarneData } from '../features/scorecard/page';
import { localIsoDate, longDate, num } from '../lib/format';
// @ts-expect-error — .mjs modülü; tipleri scripts/karne-view.d.ts içinde
import { RULER_THRESHOLD, headerMarks, rulerPercent } from '../../scripts/karne-view.mjs';

type Kind = 'oct' | 'rect' | 'oval';
import { fetchScorecard } from '../services/api/metrics';

/**
 * /karne — modelin ölçülmüş isabeti, kendi adresinde. Aynı veri panelin Model
 * sekmesinde de var ama orada kaynak gösterilebilecek bir URL'i yoktu. Sayfa
 * depodaki anlık görüntüyle açılır (ön render de onu basar, metin kaybolmaz),
 * ardından canlı ölçümü çeker; servis yoksa anlık görüntü ve tarihi kalır.
 */
function ScorecardPage() {
  useDocumentMeta(P.seoTitle, P.summary, KARNE_PATH);
  const [data, setData] = useState<KarneData>(KARNE_SNAPSHOT);
  useEffect(() => {
    let alive = true;
    fetchScorecard().then(scorecard => { if (alive && scorecard) setData(karneFromScorecard(scorecard)); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const iso = data.measuredAt ?? localIsoDate(new Date());
  const ledger = [...data.rows].sort((a, b) => b.horizon - a.horizon);

  return <main className="app article-page"><SiteNav/><article className="standalone-article karne-page">
    <nav className="breadcrumbs" aria-label="İçerik yolu"><Link to="/">Ana Sayfa</Link><span>/</span><b>{P.title}</b></nav>
    <header id="icerik">
      <p className="karne-kicker"><b>{KARNE_KICKER}</b><span aria-hidden="true">·</span>
        <span>{data.measuredAt ? `Ölçüm tarihi ${longDate(data.measuredAt)}` : 'Canlı ölçüm'}</span></p>
      <h1>{P.title}</h1><p className="karne-summary">{P.summary}</p>
      <div className="karne-marks">{(headerMarks(data.rows, iso) as [Kind, string][]).map(([kind, label]) => <Hallmark key={kind} kind={kind} label={label}/>)}
        <small>{KARNE_MARKS_NOTE}</small></div>
    </header>
    <div className="standalone-body karne-body">
      <div className="karne-ledger">{ledger.map(row => {
        const [horizon, days, mae, direction, skill] = karneCells(row);
        const view = hasView(row);
        return <div className={view ? 'karne-horizon' : 'karne-horizon is-muted'} key={row.horizon}>
          <div className="karne-horizon-head"><strong>{horizon}</strong><Hallmark kind="rect" label={view ? 'GÖRÜŞ VAR' : 'GÖRÜŞ YOK'} height={32} struck={view}/></div>
          <p className="karne-figure">{skill}</p>
          <p className="karne-figure-label">{P.columns[4]}</p>
          <dl className="karne-lines">
            <div><dt>{P.columns[3]}</dt><dd>{direction}</dd></div>
            <div><dt>{P.columns[2]}</dt><dd>{mae}</dd></div>
            <div><dt>{P.columns[1]}</dt><dd>{days}</dd></div>
            <div><dt>{KARNE_WEIGHT_LABEL}</dt><dd>{num(row.weight, 2)}</dd></div>
          </dl>
          <div className="karne-ruler" role="img" aria-label={`Ağırlık ${num(row.weight, 2)}, eşik ${num(RULER_THRESHOLD, 2)}`}>
            <span className="karne-ruler-threshold"/><span className="karne-ruler-mark" style={{ left: `${rulerPercent(row.weight)}%` }}/></div>
          <div className="karne-ruler-scale" aria-hidden="true"><span>0</span><span>eşik {num(RULER_THRESHOLD, 2)}</span><span>1</span></div>
        </div>;
      })}</div>
      <p className="karne-intro">{P.intro}</p>
      <div className="article-table-wrap">
        <table className="article-table karne-table">
          <caption>{P.tableCaption}</caption>
          <thead><tr>{P.columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
          <tbody>{data.rows.map(row => {
            const [horizon, ...cells] = karneCells(row);
            return <tr key={row.horizon} className={hasView(row) ? undefined : 'karne-muted'}>
              <th scope="row">{horizon}</th>{cells.map((cell, i) => <td key={P.columns[i + 1]}>{cell}</td>)}</tr>;
          })}</tbody>
        </table>
      </div>
      <p className="karne-meta"><small>{data.measuredAt ? `Ölçüm tarihi: ${longDate(data.measuredAt)}` : 'Canlı ölçüm'}
        {data.model && <> · Model <code>{data.model}</code></>}</small></p>
      <div className="karne-sections">{P.sections.map(section => <section key={section.heading}>
        <h2>{section.heading}</h2><div>{section.paragraphs.map((paragraph, i) => <p key={i}>{paragraph}</p>)}</div>
      </section>)}</div>
      <p className="article-updated"><small>Son güncelleme: {longDate(P.updated)}</small></p>
      <nav className="related-guides" aria-label="İlgili sayfalar"><h2>İlgili sayfalar</h2>
        <div>{P.links.map(link => <Link to={link.href} key={link.href}><b>{link.label}</b><span aria-hidden="true">→</span></Link>)}</div>
      </nav>
    </div>
  </article><SiteFooter/></main>;
}

export default ScorecardPage;
