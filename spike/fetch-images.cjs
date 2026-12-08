'use strict';
// M0 spike: fetch a small set of public-domain / CC0 underwater photographs from Wikimedia Commons (1024 px thumbnails) for smoke tests and the parity gate.
// Images go to spike/data/images (git-ignored). Each download is logged with URL, bytes, sha256, licence and credit. Not UIEB.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const FLAGDIR = process.env.UWE_FLAGDIR || path.join(__dirname, '..', '..', '.agents', 'tasks', 'underwater-enhancer'); // owner's planning folder next to the repository
const OUT = path.join(__dirname, 'data', 'images'); const LOG = path.join(__dirname, 'logs', 'downloads.jsonl');
const UA = { 'user-agent': 'uwe-spike-m0/0.1 (local feasibility test; AnirudhKaushik0211)' };
const log = (o) => fs.appendFileSync(LOG, JSON.stringify(Object.assign({ t: new Date().toISOString() }, o)) + '\n');
const OKLIC = /public domain|cc0|pd-|pd |no restrictions/i;
(async () => {
  if (fs.existsSync(path.join(FLAGDIR, 'data-limit-reached.flag'))) { console.error('STOP flag'); process.exit(3); }
  fs.mkdirSync(OUT, { recursive: true });
  const queries = ['underwater fish coral reef NOAA', 'underwater diver NOAA', 'underwater shark NOAA', 'underwater sea turtle NOAA', 'underwater coral NOAA photo library', 'underwater kelp NOAA', 'underwater wreck NOAA'];
  const found = new Map();
  for (const q of queries) {
    const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=30&gsrsearch=' + encodeURIComponent(q + ' filetype:bitmap') + '&prop=imageinfo&iiprop=url|extmetadata|size|mime&iiurlwidth=1024&iiextmetadatafilter=LicenseShortName|Credit|Artist|UsageTerms';
    const r = await fetch(url, { headers: UA }); const txt = await r.text(); log({ event: 'api', url, status: r.status, bytes: Buffer.byteLength(txt) });
    const j = JSON.parse(txt); const pages = j.query ? Object.values(j.query.pages) : [];
    for (const p of pages) {
      const ii = p.imageinfo && p.imageinfo[0]; if (!ii || ii.mime !== 'image/jpeg' || !ii.thumburl) continue;
      const lic = (ii.extmetadata && ii.extmetadata.LicenseShortName && ii.extmetadata.LicenseShortName.value) || '';
      if (!OKLIC.test(lic) || ii.width < 1000) continue;
      if (!found.has(p.title)) found.set(p.title, { title: p.title, thumburl: ii.thumburl, descurl: ii.descriptionurl, license: lic, credit: ii.extmetadata.Credit && ii.extmetadata.Credit.value, width: ii.width, height: ii.height, query: q });
    }
  }
  const list = [...found.values()].slice(0, 12); const manifest = [];
  let i = 0;
  for (const it of list) {
    const r = await fetch(it.thumburl, { headers: UA }); if (!r.ok) { log({ event: 'download-failed', url: it.thumburl, status: r.status }); continue; }
    const buf = Buffer.from(await r.arrayBuffer()); const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const name = 'ext' + String(++i).padStart(2, '0') + '.jpg'; fs.writeFileSync(path.join(OUT, name), buf);
    log({ event: 'download', url: it.thumburl, dest: 'data/images/' + name, status: r.status, bytes: buf.length, sha256: sha, license: it.license, title: it.title });
    manifest.push(Object.assign({ file: name, bytes: buf.length, sha256: sha }, it)); console.log(name, buf.length, it.license, it.title);
    await new Promise((res) => setTimeout(res, 800));
  }
  fs.writeFileSync(path.join(__dirname, 'logs', 'images-manifest.json'), JSON.stringify(manifest, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
