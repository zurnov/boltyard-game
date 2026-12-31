// A measured "tier" in the render checks (check:budget, bench:render): a quality level, optionally
// with graphics settings on top (issues #73 / #74), written `<level>[+<setting>=<value>]...`, e.g.
// `medium`, `medium+shadows=off`, `high+shadows=ultra+aa=msaa4`. The page gets the level as
// `?quality=` and the settings as `?gfx=<setting>:<value>,...` (render/world/quality.ts
// forcedGraphicsParam; honoured only together with ?quality=).

/** URL query (without a leading `?` or `&`) for a tier. */
export function tierQuery(tier) {
  // a '+' starts a setting only before `<name>=`: values may hold one (`aa=msaa2+fxaa`)
  const [level, ...settings] = tier.split(/\+(?=[A-Za-z]+=)/);
  const gfx = settings.map((s) => s.replace('=', ':')).join(',');
  return `quality=${level}${gfx ? `&gfx=${encodeURIComponent(gfx)}` : ''}`;
}
