// Results page (M10; FR-61). Reads data/results.json (written from eval/published/summary.json by scripts/make-results.mjs) and shows gates G1 to G5 with their
// numbers. The pre-registered null wordings are used as registered, followed by the counts. All text is set with textContent. No claim of accuracy is made here.
import { PRODUCT_NAME } from './strings.mjs';
const $ = (id) => document.getElementById(id);
const fill = (id, text) => { $(id).textContent = text; };
const pct = (x) => `${(x * 100).toFixed(1)} %`;
const num = (x) => (x > 0 ? `+${x.toFixed(2)}` : x.toFixed(2));
function row(tbody, cells, head = false) {
  const tr = document.createElement('tr');
  for (const c of cells) { const td = document.createElement(head ? 'th' : 'td'); td.textContent = String(c); if (head) td.scope = 'col'; tr.append(td); }
  tbody.append(tr);
}
export function render(r) {
  document.title = `${PRODUCT_NAME}: benchmark results`;
  fill('product-name', PRODUCT_NAME);
  fill('how', `The ${r.heldoutImages} held-out photos of the UIEB benchmark were never used for tuning. The gates and the split were committed before any photo was processed, each held-out decision was run exactly once, and the result is reported whichever way it falls. The reference images are the best existing output among 12 enhancement methods, not ground truth. Every number measures closeness to those references.`);
  const { G1, G2, G3, G4, G5 } = r;
  fill('g1-outcome', `${G1.pass ? 'Passed.' : 'Not met.'} ${G1.wording} Lite against the generic auto-enhance: median CIEDE2000 improvement ${num(G1.medianImprovement)} (95 % interval ${num(G1.ci[0])} to ${num(G1.ci[1])}), win rate ${pct(G1.winRate)} of ${G1.n} photos.`);
  const t1 = $('g1-table');
  row(t1.tHead, ['Arm', 'Median', 'Mean', 'Mean PSNR (dB)', 'Mean SSIM'], true);
  for (const a of r.arms) row(t1.tBodies[0], [a.name, a.medianDe00.toFixed(2), a.meanDe00.toFixed(2), a.meanPsnr.toFixed(2), a.meanSsim.toFixed(3)]);
  fill('g1-detail', `Pre-registered pass mark: ${G1.preRegistered}. Median PSNR difference ${G1.medianPsnrDifference.toFixed(2)} dB. Lite closes ${pct(r.G6.fractionClosedByMeans)} of the gap between no change and the oracle, by means (descriptive).`);
  fill('g2-outcome', `${G2.pass ? 'Passed.' : 'Not met.'} ${G2.wording} ${G2.removed}`);
  fill('g2-detail', `Lite plus depth against Lite on ${G2.n} photos: median improvement ${num(G2.medianImprovement)} (interval ${num(G2.ci[0])} to ${num(G2.ci[1])}), mean ${G2.meanImprovement.toFixed(3)}. Depth changed the output on ${G2.depthUsed} photos (${pct(G2.depthUsed / G2.n)}); the rest are identical. Pre-registered pass mark: ${G2.preRegistered}.`);
  fill('g3-outcome', `${G3.pass ? 'Passed.' : 'Not met.'} ${G3.wording} ${G3.passingGroups} of ${G3.groupsTotal} request groups met the condition (${G3.needed} were needed), on ${G3.images} photos and ${G3.pairs} photo and request pairs.`);
  const t3 = $('g3-table');
  row(t3.tHead, ['Request', 'Group size', 'Median improvement', '95 % interval', 'Met'], true);
  for (const g of G3.groups) row(t3.tBodies[0], [`${g.request}${g.text ? ` "${g.text}"` : ''}`, g.n, num(g.medianImprovement), `${num(g.ci[0])} to ${num(g.ci[1])}`, g.pass ? 'yes' : 'no']);
  fill('g3-detail', `Pre-registered pass mark: ${G3.preRegistered}. The request layer is therefore a convenience and a way to see what will change, not an accuracy feature.`);
  fill('g4-outcome', `${G4.pass ? 'Passed.' : 'Not met.'} ${G4.wording} None of the three request readers met any of the three conditions.`);
  const t4 = $('g4-table');
  row(t4.tHead, ['Group', 'Rule phrase box (not AI)', 'Standard matcher (23 MB)', 'Language model (290 MB, removed)'], true);
  for (const [name, v] of Object.entries(G4.pooled)) row(t4.tBodies[0], [`${name} (n = ${v.n})`, `${v.rules} of ${v.n}`, `${v.matcher} of ${v.n}`, `${v.languageModel} of ${v.n}`]);
  const ul = $('g4-list');
  for (const s of G4.statements) { const li = document.createElement('li'); li.textContent = s; ul.append(li); }
  fill('g5-outcome', `d = ${G5.d}. ${G5.wording[0].toUpperCase()}${G5.wording.slice(1)}.`);
  fill('g5-detail', `Counts on the ${G5.n} loose and compound requests: matcher ${G5.matcher} of ${G5.n}, language model ${G5.languageModel} of ${G5.n}. The registered rule maps any difference of 1 or less, negative values included, to the sentence above; the counts point against the language model, and n = ${G5.n} is too small to claim more either way.`);
}
fetch(new URL('../../data/results.json', import.meta.url)).then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.json(); }).then(render)
  .catch(() => { $('error').textContent = 'The results could not be read. Open the editor from the same site, or see docs/EVAL-REPORT.md.'; });