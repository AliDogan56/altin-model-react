/* Karne sayfasının ön render'ı için ölçüm anlık görüntüsü.

   /karne sayfasındaki tablo tarayıcıda canlı servisten okunur; ama Google'ın
   gördüğü HTML derlemede basılır ve derleme ağa çıkmamalı (imaj her kurulduğunda
   üçüncü bir servise bağımlı olurdu). Bu betik elle çalıştırılır, canlı ölçümü
   `src/data/scorecard-snapshot.json` dosyasına yazar ve dosya depoya işlenir.
   Model yeniden eğitildiğinde yeniden çalıştırın:

     node scripts/snapshot-scorecard.mjs [metrics adresi]
*/
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = process.argv[2] ?? 'https://onsaltinanaliz.com/model-service/v1/learning/metrics';
const response = await fetch(url);
if (!response.ok) throw new Error(`Karne alınamadı: HTTP ${response.status}`);
const data = await response.json();
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/* services/api/metrics.ts → parseScorecard ile aynı alan seçimi. */
const rows = Object.entries(data.metrics ?? {}).map(([key, m]) => ({
  horizon: Number(key), mae: num(m.mae), direction: num(m.direction),
  skill: num(m.mae_skill_vs_zero) ?? num(m.skill_vs_zero), weight: num(m.weight), oofRows: num(m.oof_rows),
})).filter(r => Number.isFinite(r.horizon) && r.mae != null && r.skill != null && r.weight != null && r.oofRows != null)
  .sort((a, b) => a.horizon - b.horizon);
if (!rows.length) throw new Error('Karne boş: hiçbir vade ayrıştırılamadı');
const snapshot = { measuredAt: new Date().toISOString().slice(0, 10), model: String(data.active_model ?? ''), rows };
await writeFile(join(root, 'src/data/scorecard-snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`${snapshot.model}: ${rows.map(r => `${r.horizon}g ağırlık ${r.weight.toFixed(2)}`).join(' · ')}`);
