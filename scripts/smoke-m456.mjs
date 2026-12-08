// Browser checks for M4 to M6 (masks, region edits, change report, reference match, looks, set mode, phrase box). Called from scripts/smoke.mjs.
// Everything is driven through the page's own controls, with the keyboard where the requirements ask for it. Synthetic images only.
import fs from 'node:fs';
import path from 'node:path';
import { makeScene, underwater } from './lib/synth.mjs';
import { encodePng } from './lib/png.mjs';
import { AUTO } from '../src/pipeline/analyse.mjs';

const scene = makeScene(480, 320);
export function makeM456Images(tmp) {
  const out = { set: [], ref: path.join(tmp, 'm456-reference.png') };
  for (let i = 0; i < 5; i++) {
    const k = 0.8 + 0.05 * ((i * 7) % 9);
    const img = underwater(scene, { beta: [0.42 * k, 0.08 * k, 0.04 * k], B: [0.01 + 0.03 * (i % 3), 0.15 + 0.04 * (i % 4), 0.25 + 0.05 * (i % 5)], z0: 1.0 + i * 1.1, gz: 0.8, gx: 0.2 });
    const p = path.join(tmp, `m456-dive-${i + 1}.png`);
    fs.writeFileSync(p, encodePng(img, 1));
    out.set.push(p);
  }
  const ref = underwater(scene, { beta: [0.2, 0.06, 0.05], B: [0.02, 0.28, 0.3], z0: 1.2, gz: 0.4, gx: 0.1 });
  fs.writeFileSync(out.ref, encodePng(ref, 1));
  let r = 0, g = 0, b = 0;
  const n = ref.width * ref.height;
  for (let i = 0; i < n; i++) { r += ref.data[4 * i]; g += ref.data[4 * i + 1]; b += ref.data[4 * i + 2]; }
  out.refMean = [r / n, g / n, b / n];
  return out;
}

// env: {d, ev, until, key, tabTo, check, info, shotEls, sleep, type, origin, DL, TMP, reloadNormal, ready, waitFile, assert, tag, imgs}
export async function runM456(env) {
  const { d, ev, until, key, check, info, shotEls, sleep, type, DL, TMP, reloadNormal, ready, waitFile, imgs, tag } = env;
  const A = env.assert;
  const c = (name, ok, detail) => { if (A) check(name, ok, detail); else if (!ok) console.log(`note (${tag}): ${name} did not hold ${JSON.stringify(detail)}`); };
  const text = (id) => ev(`document.getElementById('${id}').textContent`);
  const val = (id) => ev(`document.getElementById('${id}').value`);
  const status = () => text('status');
  const waitStatus = (prefix, ms = 60000) => until(`document.getElementById('status').textContent.startsWith(${JSON.stringify(prefix)})`, ms);
  const focus = (id) => ev(`document.getElementById('${id}').focus()`);
  const tab = async (from, to) => { await focus(from); return env.tabTo(to, 400); };
  const px = (fx, fy) => ev(`(() => { const c = document.getElementById('preview'); const g = c.getContext('2d'); const x = Math.min(c.width - 1, Math.floor(${fx} * c.width)); const y = Math.min(c.height - 1, Math.floor(${fy} * c.height)); const p = g.getImageData(x, y, 1, 1).data; return [p[0], p[1], p[2]]; })()`);
  const canvasMean = () => ev(`(() => { const c = document.getElementById('preview'); const p = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let r = 0, g = 0, b = 0, n = 0; for (let i = 0; i < p.length; i += 16) { r += p[i]; g += p[i + 1]; b += p[i + 2]; n++; } return [r / n, g / n, b / n]; })()`);
  const renders = () => ev("performance.getEntriesByName('uwe-render-latency-full').length");
  const afterRender = async (fn) => { const n = await renders(); await fn(); await until(`performance.getEntriesByName('uwe-render-latency-full').length > ${n}`, 20000); await sleep(100); };
  const coverage = async () => { const t = await text('mask-info'); const m = /covers (\d+) %/.exec(t); return m ? Number(m[1]) : -1; };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const setNumberByKeys = async (id, value, from) => { await tab(from, id); await ev('document.activeElement.select()'); await type(String(value)); await key('Tab'); };
  const out = {};

  // ---------- open, Auto-correct ----------
  await reloadNormal();
  await ready();
  await ev("document.getElementById('sample').click()");
  await waitStatus('Opened');
  await ev("document.getElementById('auto').click()");
  await waitStatus('Auto-correct applied');
  await sleep(300);
  const centreBefore = await px(0.55, 0.53);
  const cornerBefore = await px(0.02, 0.02);

  // ---------- M4: a mask by keyboard only (AC-16) ----------
  await ev('document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0)');
  const tabsMask = await env.tabTo('mask-new', 400);
  c('(M4) keyboard: Tab reaches "New empty mask" from the top of the page', tabsMask > 0, `${tabsMask} Tab presses`);
  await key('Enter');
  await until("document.getElementById('status').textContent.startsWith('Mask ')");
  c('(M4) keyboard: Enter creates the mask named in the Name field', /Mask "diver" created/.test(await status()), await status());
  await tab('mask-select', 'tool-brush-add');
  await key('ArrowDown'); await key('ArrowDown');
  const toolNow = await ev("document.querySelector('input[name=\"tool\"]:checked').value");
  c('(M4) keyboard: arrow keys pick the rectangle tool', toolNow === 'rect-add', toolNow);
  await tab('tool-rect-add', 'shape-start');
  await key('Enter');
  const kf = await ev('document.activeElement.id');
  c('(M4) keyboard: Start shape moves focus to the shape key handle', kf === 'shape-keys', kf);
  for (let i = 0; i < 5; i++) await key('ArrowRight');
  for (let i = 0; i < 3; i++) await key('ArrowDown');
  for (let i = 0; i < 4; i++) await key('ArrowRight', { shift: true });
  for (let i = 0; i < 2; i++) await key('ArrowDown', { shift: true });
  const draft = { cx: await val('shape-cx'), cy: await val('shape-cy'), w: await val('shape-w'), h: await val('shape-h') };
  c('(M4) keyboard: arrows move the shape and Shift plus arrows resize it', draft.cx === '55' && draft.cy === '53' && draft.w === '34' && draft.h === '32', draft);
  await key('Enter');
  await sleep(200);
  const cov1 = await coverage();
  c('(M4) keyboard: Enter applies the rectangle to the mask (about 34 percent by 32 percent of the photo)', cov1 >= 10 && cov1 <= 12, `covers ${cov1} %`);
  // escape cancels a draft
  await tab('mask-select', 'shape-start');
  await key('Enter');
  await key('ArrowRight');
  await key('Escape');
  await sleep(100);
  const covAfterEsc = await coverage();
  c('(M4) keyboard: Escape cancels a shape without changing the mask', covAfterEsc === cov1 && /Shape cancelled/.test(await status()), { covAfterEsc, status: await status() });
  // estimated water mask: labelled, editable
  await tab('shape-cancel', 'mask-water');
  await key('Enter');
  await waitStatus('Water mask estimated');
  const opts = await ev("[...document.getElementById('mask-select').options].map((o) => o.textContent)");
  const winfo = await text('mask-info');
  c('(M4) the estimated water mask is labelled "estimated, rough" in the list and in the info line', opts.some((o) => /water \(estimated, rough\)/.test(o)) && /estimated, rough/.test(winfo), { opts, winfo });
  const wcov = await coverage();
  await env.shotEls(`m456-${tag}-0-water-mask.png`, ['stage', 'mask-panel']);
  // Tab enters a radio group on its checked option (Rectangle, add), and one ArrowDown moves to Rectangle, erase
  await tab('mask-water', 'tool-rect-add');
  await key('ArrowDown');
  const eraseTool = await ev("document.querySelector('input[name=\"tool\"]:checked').value");
  c('(M4) keyboard: ArrowDown in the tool group picks Rectangle, erase', eraseTool === 'rect-erase', eraseTool);
  await tab('tool-rect-erase', 'shape-start');
  await key('Enter');
  await key('ArrowDown', { shift: true });
  for (let i = 0; i < 20; i++) await key('ArrowRight', { shift: true });
  await key('Enter');
  await sleep(200);
  const wcov2 = await coverage();
  c('(M4) the estimated water mask is editable: a keyboard-made erase rectangle lowers its coverage', wcov > 0 && wcov2 < wcov, { before: wcov, after: wcov2 });
  await tab('shape-cancel', 'mask-undo');
  await key('Enter');
  await sleep(150);
  c('(M4) mask undo restores the previous mask', (await coverage()) === wcov, await coverage());
  out.waterCoverage = wcov;

  // ---------- M4: region edit with the diver mask ----------
  const overlay = (on) => ev(`(() => { const o = document.getElementById('mask-overlay'); if (o.checked !== ${on}) o.click(); })()`);
  await overlay(false); // the overlay is drawn on the preview, so it is off while pixels are measured
  await focus('mask-select');
  await key('ArrowUp');
  await sleep(100);
  const selVal = await val('mask-select');
  c('(M4) keyboard: the mask list picks "diver"', selVal !== 'water' && /diver/.test(await ev("document.getElementById('mask-select').selectedOptions[0].textContent")), selVal);
  await setNumberByKeys('f-new-exposure', 1, 'mask-select');
  await tab('f-new-red_recovery', 'region-add');
  await afterRender(async () => { await key('Enter'); });
  const regionCount = await ev("document.querySelectorAll('#region-list > li').length");
  c('(M4) keyboard: Add region edit creates one region edit', regionCount === 1, regionCount);
  const centreAfter = await px(0.55, 0.53);
  const cornerAfter = await px(0.02, 0.02);
  c('(M4) region edit: the masked area is brighter and a corner outside the mask is unchanged', centreAfter[0] + centreAfter[1] + centreAfter[2] > centreBefore[0] + centreBefore[1] + centreBefore[2] + 30 && dist(cornerAfter, cornerBefore) < 1.5, { centreBefore, centreAfter, cornerBefore, cornerAfter });
  // feathering changes the boundary (AC-16): a pixel just outside the left edge of the rectangle
  const edgeX = 0.55 - 0.17;
  const wpx = await ev("document.getElementById('preview').width");
  const justOutside = (edgeX * wpx - 3) / wpx;
  const hardEdge = await px(justOutside, 0.53);
  await focus('f-r0-feather');
  await ev('document.activeElement.select()');
  await type('48');
  await afterRender(async () => { await key('Tab'); });
  const softEdge = await px(justOutside, 0.53);
  c('(M4) feathering changes the edit boundary (a pixel just outside the rectangle changes with the feather value)', dist(hardEdge, softEdge) > 3, { hardEdge, softEdge });
  await overlay(true);
  await ev('window.scrollTo(0, 0)');
  await env.shotEls(`m456-${tag}-2-masked-region-edit.png`, ['stage', 'mask-panel']);

  await overlay(false);
  // ---------- M4: change report ----------
    await focus('report-refresh');
  await key('Enter');
  await until("document.getElementById('report-status').textContent.startsWith('Report is up to date')", 60000);
  const rep = await ev(`({
    params: [...document.querySelectorAll('#report-params li')].map((l) => l.textContent),
    generated: document.getElementById('report-generated').textContent,
    canvases: document.querySelectorAll('#report-hist canvas').length,
    labels: [...document.querySelectorAll('#report-hist canvas')].map((x) => x.getAttribute('aria-label')),
    rows: [...document.querySelectorAll('#report-table tbody th')].map((t) => t.textContent),
    structure: document.getElementById('report-structure').textContent,
    clip: document.getElementById('report-clip').textContent })`);
  // the report lists only non-default settings, so Saturation is expected only while the Auto-correct constant is not 0 (it was re-tuned to 0 in M7)
  const expectedParams = ['Red recovery', 'White balance', 'Channel stretch', 'Contrast', ...(AUTO.saturation !== 0 ? ['Saturation'] : []), 'Region 1'];
  const hasAllParams = expectedParams.every((k) => rep.params.some((p) => p.startsWith(k)));
  c('(M4) change report: plain-language list names every non-default setting, including the region edit', hasAllParams, rep.params);
  c('(M4) change report: "Generated pixels: 0 %" and the statement that no pixels were generated', /^Generated pixels: 0 %\./.test(rep.generated) && /No pixels were generated\./.test(rep.generated), rep.generated);
  c('(M4) change report: four histograms (R, G, B, lightness) with text alternatives', rep.canvases === 4 && rep.labels.every((l) => /histogram/.test(l)), rep.labels);
  c('(M4) change report: colour difference rows list the mask and everything else', rep.rows.includes('Whole image') && rep.rows.some((r) => /^Mask: diver/.test(r)) && rep.rows.includes('Everything else'), rep.rows);
  c('(M4) change report: clipping before and after and the structure indicator are shown', /Clipped colour values/.test(rep.clip) && /Structure preserved/.test(rep.structure), { clip: rep.clip, structure: rep.structure });
  await ev("document.getElementById('report-html').click()");
  await ev("document.getElementById('report-json').click()");
  await waitFile((f) => f.endsWith('-change-report.html'));
  await waitFile((f) => f.endsWith('-change-report.json'));
  const dlf = fs.readdirSync(DL);
  const htmlName = dlf.find((f) => f.endsWith('-change-report.html'));
  const jsonName = dlf.find((f) => f.endsWith('-change-report.json'));
  const htmlText = htmlName ? fs.readFileSync(path.join(DL, htmlName), 'utf8') : '';
  const jsonObj = jsonName ? JSON.parse(fs.readFileSync(path.join(DL, jsonName), 'utf8')) : null;
  c('(M4) report downloads: the HTML has no script, style or external reference and says 0 percent generated; the JSON parses', !!htmlName && !/<script|<style|\sstyle=|https?:/i.test(htmlText) && /Generated pixels: 0\.0 %/.test(htmlText) && jsonObj && jsonObj.provenance.generatedFraction === 0, { htmlName, jsonName, bytes: htmlText.length });
  await ev('window.scrollTo(0, 0)');
  await env.shotEls(`m456-${tag}-1-change-report.png`, ['report-panel']);

  // ---------- M5: reference match ----------
  await ev("document.getElementById('f-r0-feather').blur()");
  const meanBefore = await canvasMean();
  await d.setFiles('#ref-file', [imgs.ref]);
  await waitStatus('Reference match applied');
  await sleep(1200);
  const meanAfter = await canvasMean();
  const dB = dist(meanBefore, imgs.refMean), dA = dist(meanAfter, imgs.refMean);
  c('(M5) reference match moves the picture towards the reference colours and says so', dA < dB && /Matched to m456-reference\.png/.test(await text('ref-info')), { distanceBefore: dB.toFixed(1), distanceAfter: dA.toFixed(1) });
  await key('z', { ctrl: true });
  await sleep(800);
  const meanUndo = await canvasMean();
  c('(M5) reference match is undoable (Ctrl+Z restores the colours)', dist(meanUndo, meanBefore) < 2, { meanBefore, meanUndo });
  await key('y', { ctrl: true });
  await sleep(800);
  c('(M5) reference match is a visible parameter: strength field and Remove match are enabled', !(await ev("document.getElementById('ref-clear').disabled")) && (await val('ref-strength')) === '0.8', await val('ref-strength'));
  await ev("document.getElementById('ref-clear').click()");
  await sleep(800);
  c('(M5) Remove match returns to the colours without a match', dist(await canvasMean(), meanBefore) < 2, await canvasMean());

  // ---------- M6: phrase box ----------
  await ev('window.scrollTo(0, 0)');
  const tabsPhrase = await (async () => { await ev('document.activeElement && document.activeElement.blur()'); return env.tabTo('phrase', 400); })();
  c('(M6) keyboard: Tab reaches the phrase box', tabsPhrase > 0, `${tabsPhrase} Tab presses`);
  const tintBefore = Number(await val('p-wb_tint'));
  await type('less green');
  await afterRender(async () => { await key('Enter'); });
  const tintAfter = Number(await val('p-wb_tint'));
  c('(M6) accepted request "less green" moves the Tint slider by +0.30 (design 7.3) and is shown as an applied change', Math.abs(tintAfter - tintBefore - 0.3) < 1e-6 && /Applied: Less green/.test(await text('plan-view')), { tintBefore, tintAfter, plan: await text('plan-view') });
  // Ctrl+Z inside a text box is the browser's own text undo, so the photo undo is reached from the Undo button
  await focus('undo');
  await key('Enter');
  await sleep(500);
  c('(M6) one request is one undo step', Math.abs(Number(await val('p-wb_tint')) - tintBefore) < 1e-6, await val('p-wb_tint'));
  await focus('phrase');
  await ev('document.activeElement.select()');
  await type('a bit more contrast');
  const conBefore = Number(await val('p-contrast'));
  await afterRender(async () => { await key('Enter'); });
  c('(M6) "a bit more contrast" adds 0.15 to Contrast', Math.abs(Number(await val('p-contrast')) - conBefore - 0.15) < 1e-6, await val('p-contrast'));
  // a region request waits for a mask
  const regionsBefore = await ev("document.querySelectorAll('#region-list > li').length");
  await ev("document.getElementById('phrase').focus(); document.getElementById('phrase').select()");
  await type('brighter water');
  await key('Enter');
  await until("document.querySelectorAll('#chips li').length > 0", 20000);
  const chipText = await text('chips');
  const regionsMid = await ev("document.querySelectorAll('#region-list > li').length");
  c('(M6) "brighter water" proposes the rough water mask as a pending chip and applies nothing yet', /Brighter: exposure \+0\.60 EV, on water/.test(chipText) && /Accept mask/.test(await ev("document.getElementById('chips').innerHTML")) && regionsMid === regionsBefore && /Not applied yet/.test(chipText), { chipText, regionsBefore, regionsMid });
  await ev('window.scrollTo(0, 0)');
  await env.shotEls(`m456-${tag}-4-phrase-accepted.png`, ['phrase-panel']);
  await ev("[...document.querySelectorAll('#chips button')].find((b) => /^Accept mask/.test(b.textContent)).focus()");
  await afterRender(async () => { await key('Enter'); });
  const regionsAfter = await ev("document.querySelectorAll('#region-list > li').length");
  c('(M6) keyboard: Accept mask adds the region edit', regionsAfter === regionsBefore + 1, regionsAfter);
  // refusal
  await ev("document.getElementById('phrase').focus(); document.getElementById('phrase').select()");
  const stateSig = await ev("JSON.stringify([...document.querySelectorAll('#sliders input[type=number]')].map((i) => i.value))");
  await type('remove the boat');
  await key('Enter');
  await sleep(300);
  const refused = await text('plan-view');
  const sugg = await ev("[...document.querySelectorAll('#plan-view .suggest')].map((b) => b.textContent)");
  c('(M6) "remove the boat" is refused honestly ("cannot do that in Lite") with at least two supported suggestions, and nothing changes', /cannot do that in Lite/.test(refused) && sugg.length >= 2 && stateSig === (await ev("JSON.stringify([...document.querySelectorAll('#sliders input[type=number]')].map((i) => i.value))")), { refused, sugg });
  await ev('window.scrollTo(0, 0)');
  await env.shotEls(`m456-${tag}-5-phrase-refused.png`, ['phrase-panel']);
  // clarification
  await ev("document.getElementById('phrase').focus(); document.getElementById('phrase').select()");
  await type('contrast');
  const conMid = await val('p-contrast');
  await key('Enter');
  await sleep(300);
  const clarifyButtons = await ev("[...document.querySelectorAll('#clarify button')].map((b) => b.textContent)");
  c('(M6) a bare "contrast" asks a question with 2 buttons and changes nothing', clarifyButtons.length === 2 && (await val('p-contrast')) === conMid, clarifyButtons);
  await afterRender(async () => { await key('Enter'); });
  c('(M6) choosing a button applies that one intent', Number(await val('p-contrast')) > Number(conMid), await val('p-contrast'));
  // a named mask as target
  await ev("document.getElementById('phrase').focus(); document.getElementById('phrase').select()");
  await type('a bit brighter on the diver');
  await key('Enter');
  await until("document.querySelectorAll('#chips li').length > 0", 10000);
  c('(M6) a target other than water works only when a mask of that name exists (the "diver" mask)', /on diver/.test(await text('chips')), await text('chips'));
  await ev("[...document.querySelectorAll('#chips button')].find((b) => /^Cancel/.test(b.textContent)).click()");
  // commands
  await ev("document.getElementById('phrase').focus(); document.getElementById('phrase').select()");
  await type('reset all');
  await key('Enter');
  await sleep(500);
  c('(M6) "reset all" resets the sliders (one history entry)', (await val('p-contrast')) === '0' && (await ev("document.getElementById('reset').disabled")), await val('p-contrast'));

  // ---------- M5: looks and sets ----------
  await ev("document.getElementById('auto').click()");
  await waitStatus('Auto-correct applied');
  await sleep(300);
  await ev("document.getElementById('look-name').value = 'Reef look'");
  await focus('look-save');
  await key('Enter');
  await waitFile((f) => f.endsWith('.uwlook.json'));
  const lookName = fs.readdirSync(DL).find((f) => f.endsWith('.uwlook.json'));
  const lookPath = path.join(DL, lookName || 'none');
  const lookText = lookName ? fs.readFileSync(lookPath, 'utf8') : '{}';
  const look = JSON.parse(lookText);
  c('(M5) saved look is a small JSON file with the format, version, state and target, and no pixels or masks', look.format === 'uwlook' && look.v === 1 && look.mode === 'adaptive' && !!look.target && lookText.length < 4000 && !/mask|regions":\s*\[\s*\{/.test(lookText) && look.state.regions.length === 0, { name: lookName, bytes: lookText.length });
  out.lookBytes = lookText.length;
  // reload, load the look file, apply it to a set of 5 photos
  await reloadNormal();
  await ready();
  c('(M5) after a reload nothing is remembered: the look must be loaded from its file', /No look loaded/.test(await text('look-info')), await text('look-info'));
  await d.setFiles('#look-file', [lookPath]);
  await until("document.getElementById('look-info').textContent.startsWith('Loaded')", 10000);
  c('(M5) the look file loads and is validated', /Look "Reef look"/.test(await text('look-info')), await text('look-info'));
  // a corrupted look is rejected with a specific message and changes nothing
  const bad = JSON.parse(lookText); bad.state.global.exposure = 5;
  const badPath = path.join(TMP, 'bad.uwlook.json'); fs.writeFileSync(badPath, JSON.stringify(bad));
  await d.setFiles('#look-file', [badPath]);
  await until("document.getElementById('error').textContent.length > 0", 10000);
  const badMsg = await text('error');
  c('(M5) a look file with an out-of-range number is rejected with a specific message and the loaded look stays', /This look file was not applied: \$\.state\.global\.exposure/.test(badMsg) && /Look "Reef look"/.test(await text('look-info')), badMsg);
  const big = path.join(TMP, 'big.uwlook.json'); fs.writeFileSync(big, JSON.stringify({ ...JSON.parse(lookText), pad: 'x'.repeat(70000) }));
  await d.setFiles('#look-file', [big]);
  await sleep(500);
  c('(M5) a look file over 64 KB is rejected', /larger than 64 KB/.test(await text('error')), await text('error'));
  await d.setFiles('#set-files', imgs.set);
  await until("document.getElementById('status').textContent.startsWith('5 photos in the set')", 120000);
  c('(M5) five synthetic photos are in the set', (await ev("document.querySelectorAll('#set-strip li').length")) === 5, { status: await status(), error: await text('error') });
  await focus('set-mode');
  await ev("document.getElementById('set-mode').value = 'adaptive'");
  await focus('set-apply');
  await key('Enter');
  await waitStatus('Look applied to 5 photos', 180000);
  const set = await ev(`({ summary: document.getElementById('set-summary').textContent, rows: document.querySelectorAll('#set-table tbody tr').length, strip: document.querySelectorAll('#set-strip li canvas').length, visible: !document.getElementById('set-report').hidden, note: document.getElementById('set-note').textContent })`);
  const m = /: ([\d.]+) before, ([\d.]+) after \((\d+) %/.exec(set.summary);
  c('(M5) consistency report (same target): spread before and after, per-photo rows, outliers explained', set.visible && set.rows === 5 && !!m && Number(m[2]) < Number(m[1]) && /outlier/i.test(set.summary) && /lower spread is not always better/.test(set.note), set);
  out.setSpread = m ? { before: Number(m[1]), after: Number(m[2]), percentOfOriginal: Number(m[3]) } : null;
  await ev('window.scrollTo(0, 0)');
  await env.shotEls(`m456-${tag}-3-set-consistency.png`, ['set-panel']);
  // same parameters
  await ev("document.getElementById('set-mode').value = 'absolute'");
  await focus('set-apply');
  await key('Enter');
  // the status line already says "Look applied" from the first run, so wait for the report itself to change
  await until("/same parameters/.test(document.getElementById('set-summary').textContent)", 180000);
  c('(M5) the same set can be applied as "same parameters"', /same parameters/.test(await text('set-summary')), await text('set-summary'));
  // open one set photo in the editor
  await ev("document.querySelectorAll('#set-strip li button')[1].click()");
  await waitStatus('Opened m456-dive-2.png', 60000);
  c('(M5) a set photo opens in the editor with the look applied (undoable)', (await ev("document.getElementById('undo').disabled")) === false && Number(await val('p-red_recovery')) > 0, await status());

  // ---------- wording and network ----------
  // the Models panel (M8) may name models and say AI in its Standard and Wide cards (AC-31); it is left out here
  const words = await ev('[...document.body.querySelectorAll("*")].filter((e) => !document.getElementById("models-panel").contains(e) && e.children.length === 0 && e.offsetParent !== null).map((e) => e.textContent).join(" ") + " " + [...document.querySelectorAll("[aria-label],[title],[placeholder]")].filter((e) => !document.getElementById("models-panel").contains(e)).map((e) => (e.getAttribute("aria-label") || "") + " " + (e.title || "") + " " + (e.getAttribute("placeholder") || "")).join(" ")');
  const badWords = words.match(/\b(ai|chat|models?|language layer)\b/gi);
  c('(M6) the phrase box and new panels never say "AI", "chat", "model" or "language layer"', !badWords, badWords);
  c('(M6) the phrase box says it uses fixed rules', /fixed rules/.test(await text('phrase-note')), await text('phrase-note'));
  return out;
}
