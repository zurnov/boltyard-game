// Projectile visuals synced from world state each frame. (Deployed devices, pick-ups and the
// other world objects moved to render/world/entities.ts — Stage 3 A2.)

import * as THREE from 'three';
import { getBarrel, isPart } from '../../shared/catalog';
import type { Team } from '../../shared/types';
import type { World } from '../../sim/World';

function projectileLook(weaponId: string): { color: number; stretch: number; scale: number } {
  if (isPart(weaponId, 'barrel')) {
    const b = getBarrel(weaponId);
    if (b.family === 'aoe') return { color: 0xff7a3a, stretch: 2.2, scale: b.cls === 'H' ? 1.6 : 1.1 };
    return { color: b.energy ? 0x7fd8ff : 0xffe08a, stretch: 2.5, scale: 0.7 };
  }
  return { color: 0xff7a3a, stretch: 2, scale: 1 };
}

export class EntityViews {
  readonly root = new THREE.Group();
  private projectiles = new Map<number, THREE.Mesh>();
  private projGeo = new THREE.SphereGeometry(0.18, 8, 6);
  private time = 0;

  sync(world: World, alpha: number, dt: number, _viewerTeam: Team): void {
    this.time += dt;
    // Projectiles
    const seen = new Set<number>();
    for (const p of world.projectiles) {
      seen.add(p.id);
      let m = this.projectiles.get(p.id);
      if (!m) {
        const look = projectileLook(p.weaponId);
        m = new THREE.Mesh(this.projGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(look.color).multiplyScalar(3) }));
        m.scale.set(look.scale, look.scale, look.scale * look.stretch);
        this.projectiles.set(p.id, m);
        this.root.add(m);
      }
      // Extrapolate within the tick for smoothness
      const t = alpha * (1 / 60);
      m.position.set(p.pos[0] + p.vel[0] * t, p.pos[1] + p.vel[1] * t, p.pos[2] + p.vel[2] * t);
      m.lookAt(m.position.x + p.vel[0], m.position.y + p.vel[1], m.position.z + p.vel[2]);
    }
    for (const [id, m] of this.projectiles) {
      if (!seen.has(id)) {
        this.root.remove(m);
        (m.material as THREE.Material).dispose();
        this.projectiles.delete(id);
      }
    }
  }
}
