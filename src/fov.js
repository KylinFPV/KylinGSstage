// 视野角 FOV 与鱼眼（小行星）渐变：纯计算模块，无 DOM、无引擎依赖。
// 复用自 KylinGSFPV packages/render-pc/src/fov.ts，保持算法/常量一致：
// - 30°–120° 矩形透视；
// - 120°–135° 矩形透视线性渐变为 PlayCanvas 鱼眼；
// - 135°–360° 纯鱼眼（强度 1，360° 为完整球面小行星）。
// PlayCanvas 鱼眼会分别从投影矩阵 p00/p11 推导水平/垂直半视场再各自缩放；
// 其自身透视矩阵在 k≠1 时各向异性，超过 180° 后 p00 变负还会挤压/塌缩。
// fisheyeLens 计算保持「像素各向同性」（projMat11 = aspect × projMat00）的 p00/p11，
// 由渲染层每帧写回相机投影矩阵。

/** 相机水平 FOV 范围（度）。 */
export const FOV_MIN_DEG = 30;
export const FOV_MAX_DEG = 360;
/** 超过该 FOV 开始由矩形透视渐变为鱼眼。 */
export const FISHEYE_START_DEG = 120;
/** 从该 FOV 起鱼眼强度为 1（纯鱼眼；180° 以上透视矩阵会反转）。 */
export const FISHEYE_FULL_DEG = 135;
/** 小行星完整球面取景：俯视相机 + 360° + 满强度鱼眼。 */
export const LITTLE_PLANET_FOV_DEG = 360;

/** 把 FOV 限制到支持范围；非法/缺失值回退到 fallback。 */
export function clampFov(fovDeg, fallback = 115) {
  if (!Number.isFinite(fovDeg)) return clampFov(fallback, 115);
  return Math.min(FOV_MAX_DEG, Math.max(FOV_MIN_DEG, fovDeg));
}

/** 给定 FOV（度）对应的 PlayCanvas gsplat.fisheye / sky.fisheye 强度（0..1）。 */
export function fisheyeForFov(fovDeg) {
  if (!(fovDeg > FISHEYE_START_DEG)) return 0;
  return Math.min(1, (fovDeg - FISHEYE_START_DEG) / (FISHEYE_FULL_DEG - FISHEYE_START_DEG));
}

/**
 * 计算 PlayCanvas 鱼眼（FisheyeProjection.update）读取的投影矩阵值：
 *
 *     r = cornerScale * tan(theta / k) / tan(E / k)
 *     k = kStart * (kMin / kStart) ^ fisheye
 *     E = min(cameraHalfFov, maxTheta - 0.01)
 *
 * 返回 p00/p11 交给相机投影矩阵后，鱼眼镜头在任意 FOV（至 360°）与任意渐变强度下
 * 保持像素各向同性，k、cornerScale、E_x 与引擎内置推导完全一致。
 *
 * @param {number} fovDeg 相机水平 FOV（度）
 * @param {number} fisheye 鱼眼强度（0..1）
 * @param {number} aspect 画布宽高比（width / height）
 */
export function fisheyeLens(fovDeg, fisheye, aspect) {
  const t = Math.min(1, Math.max(0, fisheye));
  const kMin = fovDeg / 180 + 0.15;
  const kStart = Math.max(1, fovDeg / 180 + 0.05);
  const k = kStart * Math.pow(kMin / kStart, t);
  const cornerScale = 1 + (Math.SQRT2 - 1) * t;
  const maxTheta = Math.min((k * Math.PI) / 2, 3.13);
  const effHalfFovX = Math.min((fovDeg * Math.PI) / 360, maxTheta - 0.01);
  const a = Math.max(1e-6, aspect);
  // projMat11 = aspect * projMat00  <=>  tan(E_y / k) = tan(E_x / k) / aspect
  const effHalfFovY = k * Math.atan(Math.tan(effHalfFovX / k) / a);
  const p00 = 1 / Math.tan((fovDeg * Math.PI) / 360);
  const p11 = 1 / Math.tan(effHalfFovY);
  return { p00, p11, k, cornerScale, effHalfFovX, effHalfFovY };
}
