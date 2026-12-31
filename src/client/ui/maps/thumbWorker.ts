// Map thumbnails, the drawing side: a Web Worker that works out a map's plan (thumbPlan.ts),
// paints it on an OffscreenCanvas and encodes it to PNG, so none of that runs on the main thread
// while the garage keeps rendering behind a picker. mapThumbs.ts starts it when a picker first
// needs a picture and ends it when the picker closes.
//   in:  { key, id, w, h, ratio }        a picture of map `id`, w x h CSS px at `ratio`
//   out: { key, blob, draw, ready }      `draw` = plan + paint ms, `ready` = until encoded, ms
//        { key, error }

import { getMap } from '../../../shared/maps';
import { registerDevMap } from '../../../shared/maps/devMaps';
import type { ThumbReply, ThumbRequest } from './thumbCache';
import { thumbShapes, type ThumbShape } from './thumbPlan';

const BACKGROUND = '#141821';

function paint(ctx: OffscreenCanvasRenderingContext2D, shapes: ThumbShape[]): void {
  for (const s of shapes) {
    ctx.beginPath();
    if (s.t === 'poly') {
      ctx.moveTo(s.pts[0]!, s.pts[1]!);
      for (let i = 2; i < s.pts.length; i += 2) ctx.lineTo(s.pts[i]!, s.pts[i + 1]!);
      ctx.closePath();
    } else ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    if (s.t === 'poly' && s.grad) {
      const [x0, y0, x1, y1, c0, c1] = s.grad;
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, c0);
      g.addColorStop(1, c1);
      ctx.fillStyle = g;
    } else ctx.fillStyle = s.fill;
    ctx.fill();
    if (s.stroke) {
      ctx.lineWidth = s.lw ?? 1;
      ctx.strokeStyle = s.stroke;
      ctx.stroke();
    }
  }
}

const ms = (t0: number): number => Math.round((performance.now() - t0) * 100) / 100;

self.onmessage = async (e: MessageEvent<ThumbRequest>): Promise<void> => {
  const { key, id, w, h, ratio } = e.data;
  try {
    const t0 = performance.now();
    const canvas = new OffscreenCanvas(Math.round(w * ratio), Math.round(h * ratio));
    const ctx = canvas.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, w, h);
    ctx.lineJoin = 'round';
    registerDevMap(id); // a test map the page registered from its URL (issue #89)
    paint(ctx, thumbShapes(getMap(id), w, h));
    const draw = ms(t0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    self.postMessage({ key, blob, draw, ready: ms(t0) } satisfies ThumbReply);
  } catch (err) {
    self.postMessage({ key, error: err instanceof Error ? err.message : String(err) } satisfies ThumbReply);
  }
};
