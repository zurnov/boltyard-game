import { describe, expect, it } from 'vitest';
import { gpuArgs } from '../scripts/chrome-gpu.ts';

describe('gpuArgs: the GPU flags headless Chrome is launched with', () => {
  it('uses Direct3D 11 on Windows, as before', () => {
    expect(gpuArgs('win32', {})).toEqual(['--use-angle=d3d11']);
  });

  it('uses Metal on macOS, as before', () => {
    expect(gpuArgs('darwin', {})).toEqual(['--use-angle=metal']);
  });

  it('uses the SwiftShader software GPU on Linux (CI runners have no GPU)', () => {
    expect(gpuArgs('linux', {})).toEqual(['--use-angle=swiftshader', '--enable-unsafe-swiftshader']);
  });

  it('BOLTYARD_ANGLE picks the backend on any platform (run the CI flavour locally)', () => {
    expect(gpuArgs('win32', { BOLTYARD_ANGLE: 'swiftshader' })).toEqual(['--use-angle=swiftshader', '--enable-unsafe-swiftshader']);
    expect(gpuArgs('linux', { BOLTYARD_ANGLE: 'vulkan' })).toEqual(['--use-angle=vulkan']);
  });
});
