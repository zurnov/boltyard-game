// One global patch of three's `lights_fragment_begin` chunk (shadow pass): in a scene lit by the
// split sun (exactly three shadow-casting directional lights, in this order: the sun with its
// cached whole-map shadow, the zero-intensity near-shadow light, the zero-intensity far-robot
// light — render/shadows/SunShadows.ts), the sun's light is shaded by
//   min( mix(wholeMap, near, nearWeight), farRobots )
// where nearWeight is 1 inside the near box and falls to 0 over its last NEAR_FADE_FRACTION
// (no seam on the ground). Inside the box's sharp core the whole-map lookup is skipped (the near
// map holds every caster there, sharper), and the far-robot lookup is skipped while that map is
// empty (its shadow intensity is 0). With Shadows Off (issue #73) the sun's own shadow intensity
// is 0 and no lookup runs at all. The two helper lights add no light of their own.
// Any other light set-up (garage, gallery, studio: one shadowed key light) compiles exactly as
// before. Because it is the shared chunk, every built-in lit material gets it, including the
// world and robot materials patched with onBeforeCompile, and ShaderMaterials that include it.

import * as THREE from 'three';
import { NEAR_FADE_FRACTION } from './shadowPlan';

const ORIGINAL_SHADOW = /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \][^;]*;/;
const LOOP_START = /(\t*)#pragma unroll_loop_start\n(\t*)for \( int i = 0; i < NUM_DIR_LIGHTS; i \+\+ \) \{\n/;

const lookup = (i: number): string =>
  `getShadow( directionalShadowMap[ ${i} ], directionalLightShadows[ ${i} ].shadowMapSize, directionalLightShadows[ ${i} ].shadowIntensity, directionalLightShadows[ ${i} ].shadowBias, directionalLightShadows[ ${i} ].shadowRadius, vDirectionalShadowCoord[ ${i} ] )`;

const SPLIT_SUN = /* glsl */ `
	#if defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHTS == 3 ) && ( NUM_DIR_LIGHT_SHADOWS == 3 )
	#define BOLT_SPLIT_SUN
	float boltSunShadow = 1.0;
	if ( receiveShadow && directionalLightShadows[ 0 ].shadowIntensity > 0.0 ) {
		vec2 boltNc = vDirectionalShadowCoord[ 1 ].xy / vDirectionalShadowCoord[ 1 ].w;
		vec2 boltNe = min( boltNc, 1.0 - boltNc );
		float boltNearW = smoothstep( 0.0, ${NEAR_FADE_FRACTION.toFixed(4)}, min( boltNe.x, boltNe.y ) );
		float boltNear = 1.0;
		float boltWhole = 1.0;
		if ( boltNearW > 0.0 ) boltNear = ${lookup(1)};
		if ( boltNearW < 1.0 ) boltWhole = ${lookup(0)};
		boltSunShadow = mix( boltWhole, boltNear, boltNearW );
		if ( directionalLightShadows[ 2 ].shadowIntensity > 0.0 ) boltSunShadow = min( boltSunShadow, ${lookup(2)} );
	}
	#endif
`;

let installed = false;

/** Patch THREE.ShaderChunk.lights_fragment_begin once, before any lit material compiles. */
export function installSplitSunShadows(): void {
  if (installed) return;
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const start = LOOP_START.exec(src.slice(src.indexOf('NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )')));
  if (!start || !ORIGINAL_SHADOW.test(src)) {
    console.warn('split sun shadows: three.js lights_fragment_begin changed; near shadows not combined');
    installed = true;
    return;
  }
  const dirAt = src.indexOf('NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const loopAt = dirAt + start.index;
  const bodyAt = loopAt + start[0].length;
  // the loop body up to the end of the directional loop
  const endAt = src.indexOf('#pragma unroll_loop_end', bodyAt);
  const closeAt = src.lastIndexOf('}', endAt);
  const body = src.slice(bodyAt, closeAt);
  const patchedBody = `
		#if !defined( BOLT_SPLIT_SUN ) || ( UNROLLED_LOOP_INDEX == 0 )
${body.replace(
  ORIGINAL_SHADOW,
  `#ifdef BOLT_SPLIT_SUN
		directLight.color *= boltSunShadow;
		#else
		$&
		#endif`,
)}
		#endif
	`;
  THREE.ShaderChunk.lights_fragment_begin = src.slice(0, loopAt) + SPLIT_SUN + src.slice(loopAt, bodyAt) + patchedBody + src.slice(closeAt);
  installed = true;
}
