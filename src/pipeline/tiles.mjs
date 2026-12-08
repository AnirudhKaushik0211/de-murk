// Tile planner and tiled full-resolution renderer (design 6.5). Global parameters come from the plan, which is built once, and the transmission map is
// sampled by image position, so a tile never depends on its neighbours and the tiled result equals the whole-image result exactly (no halo is needed
// while the guided filter is not in the pipeline; see docs/DECISIONS.md B1-04).
import { buildPlan, renderRegion } from './ops.mjs';

export const TILE_SIZE = 1024;

export function planTiles(width, height, tileSize = TILE_SIZE) {
  const tiles = [];
  for (let y = 0; y < height; y += tileSize) {
    for (let x = 0; x < width; x += tileSize) tiles.push({ x, y, w: Math.min(tileSize, width - x), h: Math.min(tileSize, height - y) });
  }
  return tiles;
}

// onTile(done, total) is called after each tile; a worker uses it to report progress and to yield.
export function renderTiled(img, state, analysis, { tileSize = TILE_SIZE, onTile, plan = null, masks = null } = {}) {
  plan = plan || buildPlan(state, analysis, masks);
  const { width: W, height: H, data } = img;
  const out = new Uint8ClampedArray(W * H * 4);
  const tiles = planTiles(W, H, tileSize);
  let low = 0, high = 0;
  tiles.forEach((t, i) => {
    const c = renderRegion(data, out, W, H, t.x, t.y, t.w, t.h, plan);
    low += c[0]; high += c[1];
    if (onTile) onTile(i + 1, tiles.length);
  });
  return { width: W, height: H, data: out, clipped: { low, high }, tiles: tiles.length };
}
