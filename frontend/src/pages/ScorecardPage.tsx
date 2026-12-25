import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentMeta } from '../app/useDocumentMeta';
import SiteFooter from '../components/SiteFooter';
import SiteNav from '../components/SiteNav';
import { KARNE_PAGE as P, KARNE_PATH, KARNE_SNAPSHOT, hasView, karneCells, karneFromScorecard, type KarneData } from '../features/scorecard/page';
import { longDate } from '../lib/format';
import { fetchScorecard } from '../services/api/metrics';
import DataTable from '../components/ui/DataTable';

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

  return <main className="app article-page"><SiteNav/><article className="standalone-article karne-page">
    <nav className="breadcrumbs" aria-label="İçerik yolu"><Link to="/">Ana Sayfa</Link><span>/</span><b>{P.title}</b></nav>
    <header id="icerik"><h1>{P.title}</h1><p>{P.summary}</p></header>
    <div className="standalone-body">
      <p>{P.intro}</p>
      <div className="article-table-wrap">
        <DataTable className="article-table karne-table">
          <caption>{P.tableCaption}</caption>
          <thead><tr>{P.columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
          <tbody>{data.rows.map(row => {
            const [horizon, ...cells] = karneCells(row);
            return <tr key={row.horizon} className={hasView(row) ? undefined : 'karne-muted'}>
              <th scope="row">{horizon}</th>{cells.map((cell, i) => <td key={P.columns[i + 1]}>{cell}</td>)}</tr>;
          })}</tbody>
        </DataTable>
      </div>
      <p className="karne-meta"><small>{data.measuredAt ? `Ölçüm tarihi: ${longDate(data.measuredAt)}` : 'Canlı ölçüm'}
        {data.model && <> · Model <code>{data.model}</code></>}</small></p>
      {P.sections.map(section => <section key={section.heading}>
        <h2>{section.heading}</h2>{section.paragraphs.map((paragraph, i) => <p key={i}>{paragraph}</p>)}
      </section>)}
      <p className="article-updated"><small>Son güncelleme: {longDate(P.updated)}</small></p>
      <nav className="related-guides" aria-label="İlgili sayfalar"><h2>İlgili sayfalar</h2>
        <div>{P.links.map(link => <Link to={link.href} key={link.href}><b>{link.label}</b><span aria-hidden="true">→</span></Link>)}</div>
      </nav>
    </div>
  </article><SiteFooter/></main>;
}

export default ScorecardPage;
