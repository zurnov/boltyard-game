// Garage build preview: which modules are new between two builds, so only those drop onto the
// robot on the platform (src/client/render/garage/buildDiff.ts — pure).
import { describe, expect, it } from 'vitest';
import type { RobotBuild } from '../src/shared/types';
import { addedSlots } from '../src/client/render/garage/buildDiff';

const chassisOnly: RobotBuild = { name: 'Robot 2', chassis: { frame: 'scoot', engine: 'stocker' }, body: null, head: null, weapons: [], devices: [null, null] };
const withBody: RobotBuild = { ...chassisOnly, body: { shell: 'tin', batteries: ['cell'] }, weapons: [null, null] };

describe('garage build preview', () => {
  it('putting a body on a chassis adds only the body', () => {
    expect(addedSlots(chassisOnly, withBody)).toEqual(['body']);
  });

  it('the first chassis on an empty platform drops in; a swapped weapon or a new head drops in alone', () => {
    expect(addedSlots(null, chassisOnly)).toEqual(['chassis']);
    const armed: RobotBuild = { ...withBody, weapons: [{ mechanism: 'grip', barrels: ['rivet'] }, null] };
    const swapped: RobotBuild = { ...armed, weapons: [{ mechanism: 'brute', barrels: ['rivet'] }, null] };
    expect(addedSlots(withBody, armed)).toEqual(['weapon0']);
    expect(addedSlots(armed, swapped)).toEqual(['weapon0']);
    expect(addedSlots(armed, { ...armed, head: 'bucket' })).toEqual(['head']);
  });

  it('removing a module or repainting adds nothing', () => {
    expect(addedSlots(withBody, chassisOnly)).toEqual([]);
    expect(addedSlots(withBody, { ...withBody, paint: { all: '#c8382b' } })).toEqual([]);
  });

  it('a device (Q/E gadget) fitted to the body drops in too', () => {
    expect(addedSlots(withBody, { ...withBody, devices: [null, 'pal'] })).toEqual(['device1']);
  });
});

