// 场景稳健取景：部分场景（如「汽车公园」）的 gsplat 资源 AABB 会被远处离群点拉大到上千倍，
// 直接用会导致取景相机被推到数公里外、或落到离群点云里看不到核心。
// 策略：用全部 splat 中心点的 2%–98% 分位数估算稳健范围（halfExtents），
// 再用 3D 密度网格直方图求最密集区域质心（densityCenter）作为取景目标，对准场景主体。
// 依赖：engine/index.js（Vec3）；被 scene-view.js 与 objects.js 共用。
import { Vec3 } from '../engine/index.js';

const QUANTILE_LO = 0.02;
const QUANTILE_HI = 0.98;
const MAX_SAMPLES = 120000;
const DENSITY_GRID = 16;      // 每轴网格数
const DENSITY_TOP_CELLS = 10; // 取最密集的前 N 个网格求质心
const CORE_RADIUS_QUANTILE = 0.85; // 主体半径：相对密度核心的径向距离分位数

// 遍历场景内所有带 gsplat 组件的实体（可能有多层嵌套）
function gsplatEntities(app) {
  const found = [];
  const walk = (entity) => {
    if (entity.gsplat) found.push(entity);
    for (const child of entity.children) walk(child);
  };
  walk(app.root);
  return found;
}

function quantileRange(values, loFrac, hiFrac) {
  values.sort((a, b) => a - b);
  const pick = (f) => values[Math.min(values.length - 1, Math.floor(f * values.length))];
  return [pick(loFrac), pick(hiFrac)];
}

// 在稳健范围 lo..hi 内做 DENSITY_GRID^3 直方图，取最密集网格的质心作为密度核心
function densityCenter(axes, lo, hi) {
  const n = axes[0].length;
  const B = DENSITY_GRID;
  const span = [Math.max(hi[0] - lo[0], 1e-6), Math.max(hi[1] - lo[1], 1e-6), Math.max(hi[2] - lo[2], 1e-6)];
  const hist = new Int32Array(B * B * B);
  const cellOf = new Int32Array(n);
  for (let k = 0; k < n; k++) {
    const ix = Math.max(0, Math.min(B - 1, Math.floor((axes[0][k] - lo[0]) / span[0] * B)));
    const iy = Math.max(0, Math.min(B - 1, Math.floor((axes[1][k] - lo[1]) / span[1] * B)));
    const iz = Math.max(0, Math.min(B - 1, Math.floor((axes[2][k] - lo[2]) / span[2] * B)));
    const flat = (ix * B + iy) * B + iz;
    hist[flat]++;
    cellOf[k] = flat;
  }
  const order = Array.from({ length: hist.length }, (_, i) => i).sort((a, b) => hist[b] - hist[a]);
  const top = new Set(order.slice(0, Math.min(DENSITY_TOP_CELLS, order.length)));
  let sx = 0, sy = 0, sz = 0, count = 0;
  for (let k = 0; k < n; k++) {
    if (top.has(cellOf[k])) {
      sx += axes[0][k];
      sy += axes[1][k];
      sz += axes[2][k];
      count++;
    }
  }
  return count > 0 ? new Vec3(sx / count, sy / count, sz / count) : null;
}

// 计算相对密度核心的径向距离分位数，作为「主体半径」：
// 逐轴分位盒仍会被稀疏的远景/云雾离群点拉大，而径向 85% 分位描述的是密集主体尺度。
function coreRadius(axes, center) {
  const n = axes[0].length;
  if (n === 0) return null;
  const radial = new Array(n);
  for (let k = 0; k < n; k++) {
    radial[k] = Math.hypot(axes[0][k] - center.x, axes[1][k] - center.y, axes[2][k] - center.z);
  }
  radial.sort((a, b) => a - b);
  return radial[Math.min(n - 1, Math.floor(CORE_RADIUS_QUANTILE * n))];
}

// 返回 { center, densityCenter, coreRadius, halfExtents, span }；场景没有可用 gsplat 数据时返回 null
export function measureBounds(app) {
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  const axes = [[], [], []];
  let measured = false;
  for (const entity of gsplatEntities(app)) {
    const centers = entity.gsplat?.resource?.centers;
    if (!centers || centers.length < 9) continue;
    const count = Math.floor(centers.length / 3);
    const step = Math.max(1, Math.floor(count / MAX_SAMPLES));
    const world = entity.getWorldTransform();
    const p = new Vec3();
    for (let i = 0; i < count; i += step) {
      p.set(centers[i * 3], centers[i * 3 + 1], centers[i * 3 + 2]);
      world.transformPoint(p, p);
      axes[0].push(p.x);
      axes[1].push(p.y);
      axes[2].push(p.z);
    }
    measured = true;
  }
  if (!measured) return null;
  for (let a = 0; a < 3; a++) {
    const [l, h] = quantileRange(axes[a], QUANTILE_LO, QUANTILE_HI);
    lo[a] = Math.min(lo[a], l);
    hi[a] = Math.max(hi[a], h);
  }
  const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const halfExtents = new Vec3(size[0] / 2, size[1] / 2, size[2] / 2);
  const dense = densityCenter(axes, lo, hi);
  const center = dense ?? new Vec3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
  const coreR = coreRadius(axes, center);
  return { center, densityCenter: dense, coreRadius: coreR, halfExtents, span: Math.max(size[0], size[1], size[2], 0.001) };
}
