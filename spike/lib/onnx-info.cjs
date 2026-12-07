'use strict';
// Minimal ONNX protobuf reader (no dependency): opset imports, graph inputs/outputs with declared shapes, operator histogram. Skips tensor payloads.
// Usage: node lib/onnx-info.cjs <file.onnx> ...   (prints JSON; also writes logs/onnx-info.json when run with --write)
const fs = require('fs');
const path = require('path');
function reader(buf, pos, end) {
  return {
    pos, end,
    more() { return this.pos < this.end; },
    varint() { let r = 0n, s = 0n; for (;;) { const b = buf[this.pos++]; r |= BigInt(b & 0x7f) << s; if (!(b & 0x80)) break; s += 7n; } return r; },
    tag() { const v = Number(this.varint()); return [v >> 3, v & 7]; },
    bytes() { const n = Number(this.varint()); const s = this.pos; this.pos += n; return [s, s + n]; },
    skip(wt) { if (wt === 0) this.varint(); else if (wt === 1) this.pos += 8; else if (wt === 5) this.pos += 4; else if (wt === 2) { const [, e] = this.bytes(); void e; } else throw new Error('wire ' + wt); },
  };
}
function parseValueInfo(buf, s, e) {
  const r = reader(buf, s, e); const o = { name: '', elemType: null, shape: [] };
  while (r.more()) {
    const [f, wt] = r.tag();
    if (f === 1) { const [a, b] = r.bytes(); o.name = buf.toString('utf8', a, b); }
    else if (f === 2) { // TypeProto
      const [a, b] = r.bytes(); const t = reader(buf, a, b);
      while (t.more()) {
        const [tf, twt] = t.tag();
        if (tf === 1) { // Tensor
          const [c, d] = t.bytes(); const tt = reader(buf, c, d);
          while (tt.more()) {
            const [xf, xwt] = tt.tag();
            if (xf === 1) o.elemType = Number(tt.varint());
            else if (xf === 2) { // TensorShapeProto
              const [g, h] = tt.bytes(); const sh = reader(buf, g, h);
              while (sh.more()) {
                const [sf, swt] = sh.tag();
                if (sf === 1) { const [i, j] = sh.bytes(); const dm = reader(buf, i, j); let v = '?';
                  while (dm.more()) { const [df, dwt] = dm.tag(); if (df === 1) v = Number(dm.varint()); else if (df === 2) { const [k, l] = dm.bytes(); v = buf.toString('utf8', k, l); } else dm.skip(dwt); }
                  o.shape.push(v); } else sh.skip(swt);
              }
            } else tt.skip(xwt);
          }
        } else t.skip(twt);
      }
    } else r.skip(wt);
  }
  return o;
}
const ELEM = { 1: 'float32', 2: 'uint8', 3: 'int8', 5: 'int16', 6: 'int32', 7: 'int64', 9: 'bool', 10: 'float16', 11: 'float64', 12: 'uint32', 13: 'uint64' };
function info(file) {
  const buf = fs.readFileSync(file);
  const m = reader(buf, 0, buf.length);
  const out = { file: path.basename(file), bytes: buf.length, irVersion: null, opsets: [], producer: '', inputs: [], outputs: [], ops: {}, nodeCount: 0 };
  while (m.more()) {
    const [f, wt] = m.tag();
    if (f === 1) out.irVersion = Number(m.varint());
    else if (f === 2) { const [a, b] = m.bytes(); out.producer = buf.toString('utf8', a, b); }
    else if (f === 8) { const [a, b] = m.bytes(); const o = reader(buf, a, b); let dom = '', ver = 0; while (o.more()) { const [of, owt] = o.tag(); if (of === 1) { const [x, y] = o.bytes(); dom = buf.toString('utf8', x, y); } else if (of === 2) ver = Number(o.varint()); else o.skip(owt); } out.opsets.push({ domain: dom || 'ai.onnx', version: ver }); }
    else if (f === 7) {
      const [a, b] = m.bytes(); const g = reader(buf, a, b); const inits = new Set(); const inputs = [];
      while (g.more()) {
        const [gf, gwt] = g.tag();
        if (gf === 1) { const [c, d] = g.bytes(); const n = reader(buf, c, d); let op = '', dom = ''; while (n.more()) { const [nf, nwt] = n.tag(); if (nf === 4) { const [x, y] = n.bytes(); op = buf.toString('utf8', x, y); } else if (nf === 7) { const [x, y] = n.bytes(); dom = buf.toString('utf8', x, y); } else n.skip(nwt); } const k = (dom ? dom + '::' : '') + op; out.ops[k] = (out.ops[k] || 0) + 1; out.nodeCount++; }
        else if (gf === 5) { const [c, d] = g.bytes(); const t = reader(buf, c, d); while (t.more()) { const [tf, twt] = t.tag(); if (tf === 8) { const [x, y] = t.bytes(); inits.add(buf.toString('utf8', x, y)); } else t.skip(twt); } }
        else if (gf === 11) { const [c, d] = g.bytes(); inputs.push(parseValueInfo(buf, c, d)); }
        else if (gf === 12) { const [c, d] = g.bytes(); out.outputs.push(parseValueInfo(buf, c, d)); }
        else g.skip(gwt);
      }
      out.inputs = inputs.filter((i) => !inits.has(i.name));
    } else m.skip(wt);
  }
  for (const io of out.inputs.concat(out.outputs)) io.elemType = ELEM[io.elemType] || io.elemType;
  out.ops = Object.fromEntries(Object.entries(out.ops).sort((a, b) => b[1] - a[1]));
  return out;
}
function nodes(file) {
  const buf = fs.readFileSync(file); const m = reader(buf, 0, buf.length); const out = [];
  while (m.more()) { const [f, wt] = m.tag(); if (f === 7) { const [a, b] = m.bytes(); const g = reader(buf, a, b); while (g.more()) { const [gf, gwt] = g.tag(); if (gf === 1) { const [c, d] = g.bytes(); const n = reader(buf, c, d); const o = { inputs: [], outputs: [], name: '', op: '' }; while (n.more()) { const [nf, nwt] = n.tag(); const s = () => { const [x, y] = n.bytes(); return buf.toString('utf8', x, y); }; if (nf === 1) o.inputs.push(s()); else if (nf === 2) o.outputs.push(s()); else if (nf === 3) o.name = s(); else if (nf === 4) o.op = s(); else n.skip(nwt); } out.push(o); } else g.skip(gwt); } } else m.skip(wt); }
  return out;
}
module.exports = { info, nodes };
if (require.main === module) {
  const args = process.argv.slice(2); const write = args.includes('--write');
  const res = args.filter((a) => a !== '--write').map(info);
  console.log(JSON.stringify(res, null, 1));
  if (write) fs.writeFileSync(path.join(__dirname, '..', 'logs', 'onnx-info.json'), JSON.stringify(res, null, 1));
}

