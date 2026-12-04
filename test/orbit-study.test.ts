import { describe, expect, test } from 'vitest';
import { fitBody } from '../authoring/orbit/fit';
import { cutout, guideImages, image, registerFront, sampleMask } from '../authoring/orbit/images';
import { orbitSamples } from '../authoring/orbit/sampling';
import { camera, project, raster, type Framing, type Surface } from '../authoring/orbit/surface';
import { paintedView, preparePaint } from '../authoring/orbit/projection';

const framing: Framing = { target: [0, 0, 0], orthoScale: 2, pitch: 0, frames: 73, size: 64 };
describe('character study observations', () => {
  test('front and side use the same metric axes as the orbit guide; the nearest surface supplies depth', () => {
    const points = Float32Array.from([-0.4,-0.4,0, 0.4,-0.4,0, 0,0.4,0, -0.4,-0.4,0.2, 0.4,-0.4,0.2, 0,0.4,0.2]);
    const surface: Surface = { points, faces: Uint32Array.from([3,4,5,0,1,2]), normals: Float32Array.from(points, (_,i) => +(i % 3 === 2)), parts: [] };
    const r = raster(surface, framing, 0, 64, true), index = 32 * 64 + 32;
    expect(r.mask[index]).toBe(1);
    expect(r.depth[index]).toBeCloseTo(0.2);
    expect(guideImages(r, 64).depth.data[index * 4]).toBe(195);
    const side = project(surface, framing, -90, 64);
    expect(side[9]).toBeCloseTo(38.4);
    expect(camera(framing, 0).v_to_cam).toEqual([0, 0, 1]);
  });
  test('a time-padded generated clip cannot silently acquire the guide camera labels', () => {
    const make = (n: number) => Array.from({ length: n }, (_, frame) => ({ frame, azimuth_deg: -frame * 360 / (n - 1) }));
    expect(orbitSamples(make(49), 56, 8)).toEqual([]);
    expect(orbitSamples(make(73), 73, 8).map(v => v.frame)).toEqual([0, 9, 18, 27, 36, 45, 54, 63]);
  });
  test('calibrated paint survives chroma extraction and maps to the visible triangle', () => {
    const points = Float32Array.from([-0.6, -0.6, 0, 0.6, -0.6, 0, 0, 0.6, 0]);
    const s: Surface = { points, faces: Uint32Array.from([0, 1, 2]), normals: Float32Array.from(points, (_, i) => +(i % 3 === 2)), parts: [] };
    const mask = raster(s, framing, 0, 64).mask;
    const source = image(64, 64, i => mask[i] ? [168, 35, 48] : [0, 220, 0]);
    const keyed = cutout(source);
    expect(sampleMask(keyed, 64)).toEqual(sampleMask(source, 64));
    const paint = preparePaint(s, framing, [{ yaw: 0, role: 'fit', image: keyed }]);
    const proof = paintedView(s, framing, paint, 0, 64);
    const center = (32 * 64 + 32) * 4;
    expect([...proof.pixels.data.subarray(center, center + 3)]).toEqual([168, 35, 48]);
    expect(proof.coveredFraction).toBeGreaterThan(0.99);
  });
  test('front registration preserves aspect ratio and measures its translation', () => {
    const shape = (x: number, y: number, w: number, h: number) => image(100, 100, i =>
      i%100 >= x && i%100 < x+w && Math.floor(i/100) >= y && Math.floor(i/100) < y+h ? [35,20,7] : [0,220,0]);
    const input = shape(5, 8, 11, 21), guide = shape(20, 26, 21, 41);
    const result = registerFront(input, guide);
    expect(result.transform).toEqual({ scale: 2, dx: 10, dy: 10 });
    expect(sampleMask(result.pixels, 100)[26*100+20]).toBe(1);
  });
  test('an unusable orbit returns the last usable body with its stance intact', () => {
    const seed = { params: { 'frame.height': 1.64 }, stance: { arms: -4, legs: 2 } };
    const empty = image(32, 32, () => [0, 220, 0]);
    const result = fitBody(seed, framing, [{ yaw: -45, role: 'check', image: empty }], 'orbit');
    expect(result.status).toBe('retained-previous');
    expect(result.recipe).toEqual(seed);
    expect(result.omitted[0].yaw).toBe(-45);
    expect(result.candidates).toBe(1);
  });
});
