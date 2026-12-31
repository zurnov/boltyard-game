// CONTRACTS between the Stage 3 agents (PLAN.md §4). Written by the planner.
// Implementers may ADD optional members; do not rename or remove what is here without
// updating every caller. Keep this file free of implementation.
//
//   GarageStage  — implemented by A2 in src/client/render/garage/, used by G's screens.
//   PartIcons    — implemented by A1 in src/client/render/parts/icons.ts, used by G and A3.
//   UI theme     — implemented by A3 in src/client/ui/theme/theme.css, used by G.
//                  Class names and CSS variables are listed at the top of that file.

import type { Loadout, ModuleSlot, RobotBuild, Team } from '../../shared/types';

/** Which 3D set the garage stage shows behind the UI. */
export type GarageViewMode = 'hub' | 'workbench' | 'results' | 'gallery';

/** Workbench preview: a housing part with its inset parts; `ghost` is drawn as an outline. */
export interface WorkbenchPreview {
  housing: string | null;
  insets: string[];
  /** Part id hovered/selected but not yet placed; shown as a translucent ghost in its socket. */
  ghost?: string | null;
  /** How many free sockets the ghost fills (default 1; a Twin's matching pair previews as 2). */
  ghostCount?: number;
}

export interface ResultsStageRobot {
  name: string;
  loadout: Loadout;
  team: Team;
  mvp: boolean;
}

/**
 * The 3D scene behind every garage screen: the workshop room with the selected robot on
 * its turntable (hub / build), the workbench close-up, and the results podium.
 * Pointer drag on the canvas orbits, wheel zooms; the stage handles that itself.
 */
export interface GarageStage {
  /** Make this the scene being rendered, in the given mode. Safe to call repeatedly. */
  show(mode: GarageViewMode): void;
  /** Stop rendering the garage (a battle is starting). */
  hide(): void;
  /** Robot on the platform as far as it is built (null = empty platform). Rebuilds only when it
   *  changed; with `animate`, modules new since the last call drop into place. */
  setRobot(build: RobotBuild | null, opts?: { animate?: boolean }): void;
  /** Glow/outline one module of the platform robot (hover in the build screen). */
  highlightSlot(slot: ModuleSlot | null): void;
  /** Contents of the workbench (mode 'workbench'). */
  setWorkbench(preview: WorkbenchPreview | null): void;
  /** Winning robots posed on the podium (mode 'results'). */
  setResults(robots: ResultsStageRobot[]): void;
  /** Advance animation; called every frame while shown. */
  update(dt: number): void;
  /** Issue #65: turn the view as a drag would (the pad's right stick): radians right and down. */
  orbitBy(dx: number, dy: number): void;
  dispose(): void;
}

/** Small square pictures of parts and whole modules, rendered from the real meshes. */
export interface PartIcons {
  /** Data URL (PNG, transparent background) for one part id. Cached. Never throws. */
  part(partId: string, size?: number): string;
  /** Data URL for an assembled module (housing + insets). Cached. */
  module(housing: string, insets: string[], size?: number): string;
  /** Data URL for a whole robot, three-quarter view. Cached by loadout content. */
  robot(loadout: Loadout, size?: number): string;
}
