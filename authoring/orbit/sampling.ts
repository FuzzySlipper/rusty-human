/** Only associate a generated image with a camera when the decoded video
 * and guide have the same timeline. The closing duplicate of 0° is excluded. */
export function orbitSamples(cameras: { frame: number; azimuth_deg: number }[], generatedFrames: number, count: number) {
  if (cameras.length !== generatedFrames || cameras.length <= count) return [];
  return Array.from({ length: count }, (_, i) => {
    const camera = cameras[Math.round(i * (cameras.length - 1) / count)];
    return { frame: camera.frame, yaw: camera.azimuth_deg };
  });
}
