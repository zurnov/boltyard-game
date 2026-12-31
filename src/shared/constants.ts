// Global tuning constants. Units: metres, seconds; angles in degrees unless suffixed _RAD.

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const GRAVITY = 20; // m/s^2 downward (a bit floaty-heavy, toy feel)

// Durability (§2.5): multiplies every catalogue durability (modules, deployables).
// Stage 7 single crosshair: 4 → 6 (converged side guns stopped missing, bot damage per
// gun-minute rose ~55%). Stage 7 toughness and pacing: back to 4 at the owner's request —
// "the robots are too tough"; shorter matches are fine and repair pick-ups top robots up.
export const DURABILITY_SCALE = 4;

// Weight (§2.2): over the limit, speed/accel lose 1% per 1% overweight, floor 30%.
export const OVERWEIGHT_SPEED_FLOOR = 0.3;

// Energy (§2.3)
export const ENERGY_REGEN_DELAY = 2;
export const SPRINT_SPEED_MULT = 1.35;
export const SPRINT_ENERGY_PER_SEC = 12;

// Damage routing (§2.5)
export const DESTROYED_MODULE_PASSTHROUGH = 0.5;
export const PENETRATION_FALLOFF = 0.5;
export const PENETRATION_MAX_OBSTACLES = 4;
export const JURY_RIG_TIME = 10;
export const JURY_RIG_SPEED_MULT = 0.25;

// Device durability bonus to the body (§2.6), before DURABILITY_SCALE.
export const DEVICE_BODY_BONUS = 20;
export const DEVICE_WEIGHT = 8;
/** Deployables closer than this to each other cannot be placed. */
export const DEPLOY_MIN_SPACING = 1.5;

// Controls (§2.4)
export const MAX_AIM_PITCH_DEG = 60;
/** Upper-body turn rate by shell class (deg/s): heavier shells turn slower. */
export const UPPER_TURN_RATE_DEG = { L: 260, M: 200, H: 150 } as const;
/** Chassis acceleration by frame class (m/s^2) before the weight penalty. */
export const FRAME_ACCEL = { L: 26, M: 18, H: 12 } as const;
/**
 * Minimum fraction of top speed a frame type reaches while its chassis still faces away
 * from the direction of travel (§2.4: wheelers/trackers swing round, hovers slide).
 */
export const TYPE_ALIGN_MIN = { wheeler: 0.2, tracker: 0.3, walker: 0.6, hover: 1 } as const;
/** Hovers accelerate softly so they slide. */
export const HOVER_ACCEL_MULT = 0.45;
export const HOVER_HEIGHT = 0.5;

// Terrain (§2.4)
export const MAX_TERRAIN_SLOW = 0.4;

// Robot geometry (sim hitboxes; client part builders should match these sockets)
export const CAPSULE_RADIUS = 0.9;
export const CAPSULE_HALF_HEIGHT = 0.6; // total height = 2*(half+radius) = 3.0
export const AIM_PIVOT_HEIGHT = 2.2;
export const MAX_SLOPE_DEG = 35;
/** tan(MAX_SLOPE_DEG), written out so every engine gets the same bits: the steepest rise per metre the controller climbs. */
export const MAX_CLIMB_GRADE = 0.7002075382097097;
/** tan(MAX_SLOPE_DEG + 5°) = tan 40°, written out likewise: ground steeper than this does not hold a robot, it slides off. */
export const MIN_SLIDE_GRADE = 0.8390996311772799;
/** The character controller's skin: the gap it keeps between a robot's capsule and the ground (m). */
export const CONTROLLER_OFFSET = 0.05;
/** How far down the character controller snaps a robot that was on the ground back onto it (m). */
export const SNAP_TO_GROUND = 0.35;

// Matches (§2.8)
export const COUNTDOWN_TIME = 5;
export const MATCH_TIME = 300;

// Pick-ups (§2.7)
export const PICKUP_RESPAWN = 30;
export const PICKUP_RADIUS = 1.8;
