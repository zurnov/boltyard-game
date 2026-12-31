// The GPU flags every headless-Chrome check script launches Chrome with (`[...gpuArgs(), ...]`).
// Windows: Direct3D 11; macOS: Metal; Linux: SwiftShader, the software GPU, because the CI
// runners (ubuntu) have no GPU — draw calls, triangles and lights are counts, so they hold there.
// BOLTYARD_ANGLE=<backend> overrides it, e.g. BOLTYARD_ANGLE=swiftshader to run the CI flavour
// on a PC, or BOLTYARD_ANGLE=vulkan on a Linux machine with a real GPU.
// Other platforms keep the old default (metal), as before this helper existed.
// Not for timing on Linux: SwiftShader is a software renderer (check:perf and the benches run
// on the M1 Pro and the RTX PC only).
const ANGLE_BACKEND_BY_PLATFORM: Partial<Record<NodeJS.Platform, string>> = { win32: 'd3d11', darwin: 'metal', linux: 'swiftshader' };

export function gpuArgs(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  const angle = env.BOLTYARD_ANGLE || (ANGLE_BACKEND_BY_PLATFORM[platform] ?? 'metal');
  // Chrome 137+ no longer falls back to SwiftShader for WebGL on its own; it must be allowed.
  return angle === 'swiftshader' ? [`--use-angle=${angle}`, '--enable-unsafe-swiftshader'] : [`--use-angle=${angle}`];
}
