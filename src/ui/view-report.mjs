// Change report panel (M4, design 19; FR-16, FR-22). The worker computes the numbers; this file draws them and offers the HTML and JSON downloads.
// Histograms are drawn on canvases (they have a text alternative in the table and the sentences). The report is computed when the user asks, and
// marked "out of date" when the edit changes afterwards, so a render is never slowed down by it.
import { reportToHtml, reportToJson, binTo, HIST_CHANNELS } from '../pipeline/report.mjs';
export function initReport(app) {
  const $ = app.$;
  let report = null;
  let stateSig = '';
  let busy = false;
  const status = $('report-status');
  function drawHist(canvas, before, after, colour) {
    const w = canvas.width, h = canvas.height;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    const a = binTo(before), b = binTo(after);
    const peak = Math.max(1, ...a, ...b);
    const path = (v, col, lw, dash) => {
      g.beginPath(); g.setLineDash(dash); g.lineWidth = lw; g.strokeStyle = col;
      v.forEach((x, i) => { const px = (i / (v.length - 1)) * w, py = h - (x / peak) * (h - 6) - 2; if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      g.stroke();
    };
    path(a, '#6b7a84', 2, [6, 4]);
    path(b, colour, 3, []);
    g.setLineDash([]);
  }
  function show(r) {
    $('report-body').hidden = false;
    const ul = $('report-params');
    ul.textContent = '';
    if (!r.parameters.length) { const li = document.createElement('li'); li.textContent = 'No settings were changed from the original.'; ul.append(li); }
    for (const p of r.parameters) { const li = document.createElement('li'); li.textContent = p.sentence; ul.append(li); }
    $('report-generated').textContent = `Generated pixels: ${(r.provenance.generatedFraction * 100).toFixed(1).replace(/\.0$/, '')} %. ${r.provenance.statement}`;
    const host = $('report-hist');
    host.textContent = '';
    for (const [k, name, colour] of HIST_CHANNELS) {
      const fig = document.createElement('figure');
      const cap = document.createElement('figcaption'); cap.textContent = name;
      const c = document.createElement('canvas'); c.width = 256; c.height = 90;
      c.setAttribute('role', 'img');
      const peakBefore = r.histograms.before[k].indexOf(Math.max(...r.histograms.before[k]));
      const peakAfter = r.histograms.after[k].indexOf(Math.max(...r.histograms.after[k]));
      c.setAttribute('aria-label', `${name} histogram. The most common ${name.toLowerCase()} value moved from ${peakBefore} to ${peakAfter} on a scale of 0 to 255. The original is the dashed line and the edited photo is the solid line.`);
      drawHist(c, r.histograms.before[k], r.histograms.after[k], colour);
      fig.append(cap, c); host.append(fig);
    }
    const pc = (x) => `${(x * 100).toFixed(2)} %`;
    $('report-clip').textContent = `Clipped colour values (at 0 or 255): before ${pc(r.clipping.before.low)} dark and ${pc(r.clipping.before.high)} bright; after ${pc(r.clipping.after.low)} dark and ${pc(r.clipping.after.high)} bright.`;
    const table = $('report-table');
    const head = table.querySelector('thead'); head.textContent = '';
    const hr = document.createElement('tr');
    for (const t of ['Region', 'Share of photo', 'Mean change (CIEDE2000)', 'Mean lightness change', 'Mean chroma change', 'Mean hue change (degrees)']) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = t; hr.append(th); }
    head.append(hr);
    const body = table.querySelector('tbody'); body.textContent = '';
    for (const x of r.colourDifference.rows) {
      const tr = document.createElement('tr');
      const th = document.createElement('th'); th.scope = 'row'; th.textContent = x.name; tr.append(th);
      for (const v of [`${(x.share * 100).toFixed(1)} %`, x.dE00.toFixed(2), x.dL.toFixed(2), x.dChroma.toFixed(2), x.dHueDeg.toFixed(1)]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
      body.append(tr);
    }
    $('report-structure').textContent = `${r.structure.note}: ${r.structure.ssim.toFixed(2)}.`;
    const lim = $('report-limits'); lim.textContent = '';
    for (const l of r.limits) { const li = document.createElement('li'); li.textContent = l; lim.append(li); }
  }
  async function refresh() {
    if (!app.hasImage || busy) return;
    busy = true;
    app.clearError();
    status.textContent = 'Working out the report...';
    try {
      const state = app.history.state;
      await app.prepare(state);
      const r = await app.call('report', { state, name: app.orig.name, maskIds: app.masks.usedMasks(state) });
      report = r.report;
      stateSig = JSON.stringify(state);
      show(report);
      status.textContent = `Report is up to date. Measured on a ${report.image.analysedWidth} by ${report.image.analysedHeight} pixel copy, ${Math.round(r.ms)} ms.`;
      for (const id of ['report-html', 'report-json']) $(id).disabled = false;
    } catch (e) { app.fail(e); status.textContent = 'The report could not be made.'; } finally { busy = false; }
  }
  function download(name, mime, text) {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  const base = () => (app.orig.name.replace(/\.[^.]+$/, '') || 'photo');
  app.report = { refresh }; // M11: the landing examples refresh the report after an action
  $('report-refresh').addEventListener('click', refresh);
  $('report-html').addEventListener('click', () => { if (!report) return; download(`${base()}-change-report.html`, 'text/html', reportToHtml(report)); app.say('Change report downloaded as HTML. It contains numbers and text only, no photo.'); });
  $('report-json').addEventListener('click', () => { if (!report) return; download(`${base()}-change-report.json`, 'application/json', reportToJson(report)); app.say('Change report downloaded as JSON. It contains numbers and text only, no photo.'); });
  app.on('loaded', () => {
    report = null; stateSig = '';
    $('report-body').hidden = true;
    $('report-refresh').disabled = false;
    for (const id of ['report-html', 'report-json']) $(id).disabled = true;
    status.textContent = 'Make an edit, then choose Update report.';
  });
  app.on('state', () => {
    if (report && JSON.stringify(app.history.state) !== stateSig) status.textContent = 'The report is out of date. Choose Update report.';
  });
}
