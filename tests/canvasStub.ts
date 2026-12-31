// A do-nothing 2D canvas for node tests that build client meshes whose materials paint
// textures (render/world/textures.ts): drawing calls are no-ops, pixel reads return zeros.
export function installCanvasStub(): void {
  const g = globalThis as { document?: unknown; Image?: unknown };
  if (g.document) return;
  const noop = (): unknown => anyObj;
  const anyObj: unknown = new Proxy(noop, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : anyObj), apply: () => anyObj });
  const ctx = (c: { width: number; height: number }): unknown =>
    new Proxy(
      {},
      {
        get: (_t, k) => {
          if (k === 'canvas') return c;
          if (k === 'getImageData' || k === 'createImageData')
            return (_x: number, _y: number, w = c.width, h = c.height) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h });
          if (k === 'measureText') return () => ({ width: 0 });
          return noop;
        },
        set: () => true,
      },
    );
  const canvas = (): unknown => {
    const c = { width: 300, height: 150, style: {}, getContext: () => ctx(c), toDataURL: () => '', addEventListener: noop };
    return c;
  };
  g.document = { createElement: (tag: string) => (tag === 'canvas' ? canvas() : anyObj), createElementNS: () => canvas() };
}
