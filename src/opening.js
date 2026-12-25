// Same scan coordinates and default yaw as FPV findSpawn() without collision correction.
export function openingPose(camera) {
  const valid = v => Array.isArray(v) && v.length >= 3 && v.slice(0,3).every(Number.isFinite);
  if (!valid(camera?.position) || !valid(camera?.target)) return { position: [0, 1.5, 0], yaw: 0, distance: 1 };
  const [x,y,z] = camera.position;
  const [a,b,c] = camera.target;
  const yaw = a === x && c === z ? 0 : Math.atan2(x-a, z-c) * 180 / Math.PI;
  return { position: [x,y,z], yaw, distance: Math.hypot(a-x,b-y,c-z) || 1 };
}
