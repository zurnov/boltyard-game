// Inventory tiles (icon + always a text label, so screens work before icons arrive) and the
// robot stat block used by the hub and the build screen.

import { findPart, getBattery, getBarrel, getDevice, getEngine, getFrame, getHead, getMechanism, getShell } from '../../../shared/catalog';
import { computeStats } from '../../../shared/loadout';
import type { PartIcons } from '../../render/api';
import { moduleName, robotLoadout, robotStatus, type ProfileData } from '../../profile/model';
import { esc, fmt } from '../dom';
import { dots, partClass } from './partInfo';

export interface TileOpts {
  action?: string;
  data?: Record<string, string | number>;
  count?: number;
  stamp?: string;
  selected?: boolean;
  locked?: boolean;
  inuse?: boolean;
  badge?: string;
  sub?: string;
}

function dataAttrs(o: TileOpts): string {
  return Object.entries(o.data ?? {})
    .map(([k, v]) => ` data-${k}="${esc(v)}"`)
    .join('');
}

function tile(img: string, label: string, o: TileOpts, tipAttr: string, cls = ''): string {
  const state = `${o.selected ? ' is-selected' : ''}${o.locked ? ' is-locked' : ''}${o.inuse ? ' is-inuse' : ''}`;
  return `<button class="by-tile g-tile${state} ${cls}" ${o.action ? `data-action="${o.action}"` : ''}${dataAttrs(o)} ${tipAttr}>
    <img class="by-tile__img g-tile__img" src="${img}" alt="" draggable="false" />
    <span class="by-tile__name g-tile__label">${esc(label)}</span>
    ${o.sub ? `<span class="g-tile__sub by-sub">${o.sub}</span>` : ''}
    ${o.count !== undefined && o.count > 1 ? `<span class="by-chip g-tile__count">×${o.count}</span>` : ''}
    ${o.badge ? `<span class="by-tile__badge g-tile__badge">${o.badge}</span>` : ''}
    ${o.stamp ? `<span class="by-tile__stamp">${esc(o.stamp)}</span>` : ''}
  </button>`;
}

export function partTile(icons: PartIcons, partId: string, o: TileOpts = {}): string {
  const p = findPart(partId);
  const name = p?.name ?? partId;
  const d = p ? dots(partClass(p)) : '';
  return tile(icons.part(partId, 96), name, { ...o, sub: o.sub ?? d }, `data-tip-part="${esc(partId)}"`);
}

export function moduleTile(icons: PartIcons, housing: string, insets: string[], o: TileOpts = {}): string {
  const p = findPart(housing);
  return tile(
    icons.module(housing, insets, 96),
    moduleName(housing, insets),
    { ...o, sub: o.sub ?? (p ? dots(partClass(p)) : '') },
    `data-tip-module="${esc(housing)}|${esc(insets.join(','))}"`,
    'g-tile--module',
  );
}

/** Weight of whatever is mounted (works for incomplete robots too). */
function partialWeight(p: ProfileData, slot: number): { weight: number; limit: number | null } {
  const r = p.robots[slot]!;
  let w = 0;
  if (r.body) w += getShell(r.body.shell).weight + r.body.batteries.reduce((a, b) => a + getBattery(b).weight, 0);
  if (r.head) w += getHead(r.head).weight;
  for (const m of r.weapons) if (m) w += getMechanism(m.mechanism).weight + m.barrels.reduce((a, b) => a + getBarrel(b).weight, 0);
  for (const d of r.devices) if (d) w += getDevice(d).weight;
  const limit = r.chassis ? getFrame(r.chassis.frame).weightLimit + getEngine(r.chassis.engine).weightLimitMod : null;
  return { weight: w, limit };
}

export function rankHtml(rank: number): string {
  return `<span class="by-chip by-chip--rank g-rank" data-tip="Robot rank ${rank} of 7 — from weapon count, devices and upgrade levels. Bots in your battles are built to this rank.">${rank}</span>`;
}

/** Live stats block (§2.11 right panel). */
export function robotStatsHtml(p: ProfileData, slot: number): string {
  const r = p.robots[slot]!;
  const l = robotLoadout(p, slot);
  const st = robotStatus(r);
  const row = (label: string, value: string, tip = ''): string =>
    `<div class="by-stat g-statrow"${tip ? ` data-tip="${esc(tip)}"` : ''}><span class="by-stat__label">${label}</span><span class="by-stat__value">${value}</span></div>`;
  const { weight, limit } = partialWeight(p, slot);
  const over = limit !== null && weight > limit;
  const wfrac = limit ? Math.min(1, weight / limit) : 0;
  const weightRow = `
    <div class="g-statrow g-weight" data-tip="Total weight of shell, batteries, head, weapons and devices against the chassis limit. Over the limit the robot loses 1% speed per 1% overweight.">
      <div class="by-stat"><span class="by-stat__label">Weight / Limit</span><span class="by-stat__value ${over ? 'g-bad' : ''}">${fmt(weight)} / ${limit === null ? '—' : fmt(limit)}${over ? ' ⚠' : ''}</span></div>
      <div class="by-bar"><div class="by-bar__fill ${over ? 'by-bar__fill--bad' : wfrac > 0.9 ? 'by-bar__fill--warn' : 'by-bar__fill--good'}" style="width:${Math.round(wfrac * 100)}%"></div></div>
    </div>`;
  if (!l) {
    return `${weightRow}
      <div class="g-missing by-sub">Still needs ${st.missing.map(esc).join(', ')} before it can fight.</div>`;
  }
  const s = computeStats(l);
  return `
    ${row('Durability', fmt(s.totalDurability), 'Sum of chassis, body, head and weapon module durability')}
    ${weightRow}
    ${row('Speed', `${fmt(s.topSpeed, 1)} m/s${s.overweight ? ' <span class="g-bad">(overweight)</span>' : ''}`, 'Top speed after engine and weight')}
    ${row('Energy', fmt(s.energyCapacity), 'Battery capacity: powers energy weapons, devices and sprint')}
    ${row('Energy regen', `${fmt(s.energyRegen, 1)}/s`, 'Starts 2 s after you stop firing or using devices')}
    ${row('Total DPS', fmt(s.dps, 1), 'Damage per second of all weapons at full accuracy')}
    ${row('Rank', rankHtml(s.rank))}`;
}
