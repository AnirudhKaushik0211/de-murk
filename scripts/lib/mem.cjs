'use strict';
// Samples private bytes and working set of every browser process that belongs to one user-data-dir, by process type.
// One long-running PowerShell child: refreshes the process list (with command lines, slow) every 40th loop and reads memory of the known pids (fast) on each loop.
// stop() ends it; summarize() returns peaks. Windows only (the reference machine).
const { spawn } = require('child_process');
function startSampler(profileDir, intervalMs) {
  const needle = profileDir.replace(/'/g, "''");
  const ps = `$n='${needle}'; $i=0; $known=@{}; while($true){
 if($i % 40 -eq 0){ $known=@{}; Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($n) } | ForEach-Object { $t='browser'; if($_.CommandLine -match '--type=([a-z\\-]+)'){ $t=$Matches[1] }; $known[[int]$_.ProcessId]=$t } }
 $o=@(); if($known.Count){ foreach($p in @(Get-Process -Id @($known.Keys) -ErrorAction SilentlyContinue)){ $o += [pscustomobject]@{pid=$p.Id;type=$known[$p.Id];priv=[int64]$p.PrivateMemorySize64;ws=[int64]$p.WorkingSet64} } }
 ConvertTo-Json -Compress -InputObject @($o); $i++; Start-Sleep -Milliseconds ${intervalMs || 50} }`;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { stdio: ['ignore', 'pipe', process.env.MEMDBG ? 'inherit' : 'ignore'] });
  const samples = [];
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try { const arr = JSON.parse(line); samples.push({ t: Date.now(), procs: Array.isArray(arr) ? arr : [arr] }); } catch (e) { /* partial */ }
    }
  });
  const r1 = (v) => Math.round(v * 10) / 10;
  const summarize = (from, to) => {
    const sel = samples.filter((s) => (!from || s.t >= from) && (!to || s.t <= to) && s.procs.length);
    const peak = { total_priv_MB: 0, total_ws_MB: 0, by_type_priv_MB: {}, by_type_ws_MB: {}, max_single_process_priv_MB: {}, samples: sel.length };
    for (const s of sel) {
      const tot = {}, totw = {}; let sp = 0, sw = 0;
      for (const p of s.procs) {
        tot[p.type] = (tot[p.type] || 0) + p.priv; totw[p.type] = (totw[p.type] || 0) + p.ws; sp += p.priv; sw += p.ws;
        peak.max_single_process_priv_MB[p.type] = Math.max(peak.max_single_process_priv_MB[p.type] || 0, p.priv / 1e6);
      }
      peak.total_priv_MB = Math.max(peak.total_priv_MB, sp / 1e6); peak.total_ws_MB = Math.max(peak.total_ws_MB, sw / 1e6);
      for (const k of Object.keys(tot)) { peak.by_type_priv_MB[k] = Math.max(peak.by_type_priv_MB[k] || 0, tot[k] / 1e6); peak.by_type_ws_MB[k] = Math.max(peak.by_type_ws_MB[k] || 0, totw[k] / 1e6); }
    }
    const r = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r1(v)]));
    peak.total_priv_MB = r1(peak.total_priv_MB); peak.total_ws_MB = r1(peak.total_ws_MB);
    peak.by_type_priv_MB = r(peak.by_type_priv_MB); peak.by_type_ws_MB = r(peak.by_type_ws_MB); peak.max_single_process_priv_MB = r(peak.max_single_process_priv_MB);
    return peak;
  };
  return { samples, summarize, stop: () => { try { child.kill(); } catch (e) { /* gone */ } } };
}
module.exports = { startSampler };


