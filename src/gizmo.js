// 选中物体的三轴操作手柄（Gizmo）：视口上叠一层 2D canvas 覆盖层。
// - 透明线框框架：按物体位置/旋转/缩放每帧投影 AABB 的 6 个半透明面与 12 条棱，拖动时实时高亮变化
// - 手柄：位置模式拖箭头、大小模式拖末端方块、旋转模式拖 3D 投影圆环（顺序 X→Y→Z，Z 第三）
// - 视图辅助：左上角 XYZ 罗盘、比例尺、选中物体在屏幕外的方向指示
// - 背面轴自动半透明；可选等比缩放与步进吸附（由调用方注入）
// 依赖：engine/index.js（Vec3、Quat）。
import { Vec3, Quat } from '../engine/index.js';

const AXES = [
  { id: 0, key: 'x', name: 'X', color: '#ff5252', dir: new Vec3(1, 0, 0) },
  { id: 1, key: 'y', name: 'Y', color: '#69f0ae', dir: new Vec3(0, 1, 0) },
  { id: 2, key: 'z', name: 'Z', color: '#4fc3f7', dir: new Vec3(0, 0, 1) },
];
const HANDLE_PX = 86;                          // 轴手柄在屏幕上的目标长度（CSS 像素）
const LABEL_GAP = 14;                          // 轴字母圆点距箭头尖端的距离
const LABEL_R = 9;                             // 轴字母圆点半径
const HIT_PX = 12;                             // 箭头/轴线命中半径
const RING_RADII = [60, 72, 84];               // 旋转模式 X/Y/Z 圆环的目标屏幕半径
const RING_ANGLES = [-Math.PI / 2, 0.15, Math.PI / 4]; // X 顶部、Y 右侧、Z 右下（避免标签重叠）
const RING_SEGMENTS = 48;
const DPR_MAX = 2;
const COMPASS_C = { x: 54, y: 54, r: 27 };     // 左上角罗盘

// 旋转圆环所在平面的两根基向量（各绕对应轴）
const RING_BASIS = [
  [new Vec3(0, 1, 0), new Vec3(0, 0, 1)], // X 环：YZ 平面
  [new Vec3(1, 0, 0), new Vec3(0, 0, 1)], // Y 环：XZ 平面
  [new Vec3(1, 0, 0), new Vec3(0, 1, 0)], // Z 环：XY 平面
];

// 单位立方体（±0.5）：8 顶点、12 棱、6 面（索引）
const BOX_CORNERS = [
  [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5],
  [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5],
];
const BOX_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];
const BOX_FACES = [
  [0, 1, 3, 2], [4, 5, 7, 6],
  [0, 1, 5, 4], [2, 3, 7, 6],
  [0, 2, 6, 4], [1, 3, 7, 5],
];

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// 屏幕射线 ray(origin + s*dir) 与轴线 (p0 + t*axisDir) 的最近点参数 t；近乎平行返回 null
function axisParam(ray, p0, D) {
  const w0x = ray.origin.x - p0.x;
  const w0y = ray.origin.y - p0.y;
  const w0z = ray.origin.z - p0.z;
  const b = ray.dir.x * D.x + ray.dir.y * D.y + ray.dir.z * D.z;
  const d = ray.dir.x * w0x + ray.dir.y * w0y + ray.dir.z * w0z;
  const e = D.x * w0x + D.y * w0y + D.z * w0z;
  const denom = 1 - b * b;
  if (denom < 1e-4) return null;
  return (e - b * d) / denom;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// 把世界坐标里半径 radiusWorld、位于 (u,v) 平面的圆环采样点投影到屏幕
function projectRing(cam, center, u, v, radiusWorld, outPts) {
  outPts.length = 0;
  let ok = true;
  for (let i = 0; i < RING_SEGMENTS; i += 1) {
    const a = (i / RING_SEGMENTS) * Math.PI * 2;
    const c = Math.cos(a) * radiusWorld;
    const s = Math.sin(a) * radiusWorld;
    const p = new Vec3(
      center.x + u.x * c + v.x * s,
      center.y + u.y * c + v.y * s,
      center.z + u.z * c + v.z * s,
    );
    const o = { x: 0, y: 0 };
    cam.worldToScreen(p, o);
    outPts.push(o);
    if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) ok = false;
  }
  return ok;
}

export function createGizmo({
  parent, getCamera, getSelected, getMode, getSnap, getUniform, rayFromScreen, onDrag, onCommit,
}) {
  const canvas = document.createElement('canvas');
  canvas.id = 'gizmo-overlay';
  parent.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const out = new Vec3();

  let hoverAxis = null;
  let drag = null;
  let cached = null; // 每帧投影结果，命中检测复用
  let raf = 0;
  let disposed = false;

  function updateCursor() {
    parent.style.cursor = drag ? 'grabbing' : (hoverAxis != null ? 'grab' : '');
  }

  // 投影：物体中心、三轴端点、旋转圆环、线框信息 → 屏幕 CSS 像素（相对视口左上角）
  function layout() {
    const camEntity = getCamera();
    const sel = getSelected();
    if (!camEntity?.camera || !sel) return null;
    const cam = camEntity.camera;
    const rect = parent.getBoundingClientRect();
    const [px, py, pz] = sel.position;
    const world = new Vec3(px, py, pz);
    const vm = cam.viewMatrix.data;
    const vz = vm[2] * px + vm[6] * py + vm[10] * pz + vm[14];
    if (vz > -0.05) return null; // 相机背后（屏幕外指示单独计算）
    cam.worldToScreen(world, out);
    const center = { x: out.x, y: out.y };
    const camPos = camEntity.getPosition();
    const toCam = new Vec3(camPos.x - px, camPos.y - py, camPos.z - pz);
    const dist = Math.hypot(toCam.x, toCam.y, toCam.z);
    const halfFov = (cam.fov * Math.PI) / 360;
    const axisLen = Math.max(1e-4, (HANDLE_PX * 2 * dist * Math.tan(halfFov)) / Math.max(1, rect.height));
    const axes = AXES.map((ax) => {
      const ex = px + ax.dir.x * axisLen;
      const ey = py + ax.dir.y * axisLen;
      const ez = pz + ax.dir.z * axisLen;
      const evz = vm[2] * ex + vm[6] * ey + vm[10] * ez + vm[14];
      // 轴是否背离相机（用于半透明显示背面轴）
      const away = ax.dir.x * toCam.x + ax.dir.y * toCam.y + ax.dir.z * toCam.z < 0;
      if (evz > -0.05) return { ...ax, tip: null, away };
      cam.worldToScreen(new Vec3(ex, ey, ez), out);
      return { ...ax, tip: { x: out.x, y: out.y }, away };
    });
    // 3D 透视旋转环（平面内圆环投影为椭圆）
    const rings = RING_BASIS.map(([u, v], i) => {
      const rw = axisLen * (RING_RADII[i] / HANDLE_PX);
      const pts = [];
      const okRing = projectRing(cam, world, u, v, rw, pts);
      // 圆环所在平面的法线 = 对应轴；与 toCam 点积判断朝向（背面半透明）
      const facing = AXES[i].dir.x * toCam.x + AXES[i].dir.y * toCam.y + AXES[i].dir.z * toCam.z;
      return { pts, ok: okRing, away: Math.abs(facing) < rw * 1e-4 ? false : facing < 0 };
    });
    return { rect, center, axes, axisLen, world, sel, cam, camEntity, camPos, toCam, dist, rings };
  }

  // 透明线框框架：物体的局部单位盒 → 旋转/缩放/平移 → 投影；返回 8 个屏幕点（任一在相机后返回 null）
  function boxProjection(L) {
    const { sel, cam } = L;
    const vm = cam.viewMatrix.data;
    const q = new Quat().setFromEulerAngles(sel.rotation[0], sel.rotation[1], sel.rotation[2]);
    const pts = [];
    for (const [bx, by, bz] of BOX_CORNERS) {
      const local = new Vec3(bx * sel.scale[0], by * sel.scale[1], bz * sel.scale[2]);
      const r = q.transformVector(local);
      const wx = r.x + sel.position[0];
      const wy = r.y + sel.position[1];
      const wz = r.z + sel.position[2];
      const vz = vm[2] * wx + vm[6] * wy + vm[10] * wz + vm[14];
      if (vz > -0.03) return null; // 任意角在相机后时不画，避免跳变
      const o = { x: 0, y: 0 };
      cam.worldToScreen(new Vec3(wx, wy, wz), o);
      if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) return null;
      pts.push(o);
    }
    return pts;
  }

  function drawWireframe(pts, active) {
    if (!pts) return;
    // 半透明面（低透明度，能透出后面的点云与物体）
    ctx.fillStyle = active ? 'rgba(255, 183, 77, 0.17)' : 'rgba(230, 233, 239, 0.065)';
    for (const f of BOX_FACES) {
      ctx.beginPath();
      ctx.moveTo(pts[f[0]].x, pts[f[0]].y);
      for (let i = 1; i < f.length; i += 1) ctx.lineTo(pts[f[i]].x, pts[f[i]].y);
      ctx.closePath();
      ctx.fill();
    }
    // 棱：常显为浅白；拖动中高亮为橙色并加粗
    ctx.strokeStyle = active ? '#ffb74d' : 'rgba(230, 233, 239, 0.82)';
    ctx.lineWidth = active ? 2.4 : 1.4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const [a, b] of BOX_EDGES) {
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
    }
    ctx.stroke();
    // 顶点小圆点（拖动时更明显）
    if (active) {
      ctx.fillStyle = '#ffb74d';
      for (const p of pts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawAxes(center, axes, mode) {
    for (const ax of axes) {
      if (!ax.tip) continue;
      const active = drag?.axis === ax.id || hoverAxis === ax.id;
      const dx = ax.tip.x - center.x;
      const dy = ax.tip.y - center.y;
      const len = Math.hypot(dx, dy);
      if (len < 2) continue;
      const ux = dx / len;
      const uy = dy / len;
      ctx.save();
      // 背面轴半透明；悬停/拖动时恢复全不透明
      ctx.globalAlpha = active || !ax.away ? 1 : 0.38;
      ctx.strokeStyle = ax.color;
      ctx.lineWidth = active ? 5 : 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(center.x, center.y);
      ctx.lineTo(ax.tip.x, ax.tip.y);
      ctx.stroke();
      ctx.fillStyle = ax.color;
      if (mode === 'scale') {
        const half = active ? 6 : 5;
        ctx.fillRect(ax.tip.x - half, ax.tip.y - half, half * 2, half * 2);
      } else {
        const bx = ax.tip.x - ux * 13;
        const by = ax.tip.y - uy * 13;
        const wing = active ? 7 : 5.5;
        ctx.beginPath();
        ctx.moveTo(ax.tip.x, ax.tip.y);
        ctx.lineTo(bx - uy * wing, by + ux * wing);
        ctx.lineTo(bx + uy * wing, by - ux * wing);
        ctx.closePath();
        ctx.fill();
      }
      // 轴字母圆点
      const lx = ax.tip.x + ux * LABEL_GAP;
      const ly = ax.tip.y + uy * LABEL_GAP;
      ctx.fillStyle = active ? '#ffffff' : ax.color;
      ctx.beginPath();
      ctx.arc(lx, ly, LABEL_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = active ? ax.color : '#08121f';
      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ax.name, lx, ly + 0.5);
      ctx.restore();
    }
  }

  function drawRings(L) {
    L.rings.forEach((ring, i) => {
      if (!ring.ok || ring.pts.length < 3) return;
      const ax = AXES[i];
      const active = drag?.axis === ax.id || hoverAxis === ax.id;
      ctx.save();
      ctx.globalAlpha = active || !ring.away ? 1 : 0.35;
      ctx.strokeStyle = ax.color;
      ctx.lineWidth = active ? 5 : 3;
      ctx.beginPath();
      ctx.moveTo(ring.pts[0].x, ring.pts[0].y);
      for (let k = 1; k < ring.pts.length; k += 1) ctx.lineTo(ring.pts[k].x, ring.pts[k].y);
      ctx.closePath();
      ctx.stroke();
      // 标签放在环上固定角度处
      const a = RING_ANGLES[i];
      const [u, v] = RING_BASIS[i];
      const rw = L.axisLen * (RING_RADII[i] / HANDLE_PX);
      const lp = new Vec3(
        L.world.x + u.x * Math.cos(a) * rw + v.x * Math.sin(a) * rw,
        L.world.y + u.y * Math.cos(a) * rw + v.y * Math.sin(a) * rw,
        L.world.z + u.z * Math.cos(a) * rw + v.z * Math.sin(a) * rw,
      );
      const lo = { x: 0, y: 0 };
      L.cam.worldToScreen(lp, lo);
      ctx.globalAlpha = 1;
      ctx.fillStyle = active ? '#ffffff' : ax.color;
      ctx.beginPath();
      ctx.arc(lo.x, lo.y, LABEL_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = active ? ax.color : '#08121f';
      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ax.name, lo.x, lo.y + 0.5);
      ctx.restore();
    });
  }

  // 左上角 XYZ 罗盘 + 比例尺（始终绘制，不依赖是否选中）
  function drawCompass(L) {
    const camEntity = getCamera();
    const cam = camEntity?.camera;
    if (!cam) return;
    const vm = cam.viewMatrix.data;
    const { x: cx, y: cy, r: R } = COMPASS_C;
    ctx.save();
    ctx.fillStyle = 'rgba(20, 23, 28, .72)';
    ctx.strokeStyle = 'rgba(255, 255, 255, .14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, R + 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // 按视空间 z（朝向相机为正）排序，背面轴先画且半透明
    const items = AXES.map((ax) => {
      const d = ax.dir;
      const sx = vm[0] * d.x + vm[4] * d.y + vm[8] * d.z;
      const sy = vm[1] * d.x + vm[5] * d.y + vm[9] * d.z;
      const sz = vm[2] * d.x + vm[6] * d.y + vm[10] * d.z;
      return { ax, sx, sy, sz };
    }).sort((a, b) => a.sz - b.sz);
    for (const it of items) {
      const ex = cx + it.sx * R;
      const ey = cy - it.sy * R;
      ctx.globalAlpha = it.sz < 0 ? 0.45 : 1;
      ctx.strokeStyle = it.ax.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.fillStyle = it.ax.color;
      ctx.beginPath();
      ctx.arc(ex, ey, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#08121f';
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(it.ax.name, ex, ey + 0.5);
    }
    ctx.restore();

    // 比例尺：按选中物体深度换算「每像素多少世界单位」，取整到 1/2/5×10^n
    if (L?.sel && L.rect.height > 0) {
      const vz = vm[2] * L.world.x + vm[6] * L.world.y + vm[10] * L.world.z + vm[14];
      const d = -vz;
      if (d > 0.01) {
        const worldPerPx = (2 * d * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(1, L.rect.height);
        const raw = worldPerPx * 70;
        const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
        const m = raw / p;
        const nice = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
        const barPx = nice / worldPerPx;
        const x = 14;
        const y = cy + R + 30;
        ctx.save();
        ctx.strokeStyle = 'rgba(230, 233, 239, .85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y - 4);
        ctx.lineTo(x, y);
        ctx.lineTo(x + barPx, y);
        ctx.lineTo(x + barPx, y - 4);
        ctx.stroke();
        ctx.fillStyle = 'rgba(230, 233, 239, .9)';
        ctx.font = '600 11px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`≈ ${+nice.toPrecision(3)} 单位`, x, y - 5);
        ctx.restore();
      }
    }
  }

  // 选中物体在屏幕外（或相机后）时，在视口边缘画方向箭头
  function drawOffscreen(sel, rect, cam, camPos) {
    const vm = cam.viewMatrix.data;
    const px = sel.position[0];
    const py = sel.position[1];
    const pz = sel.position[2];
    const vx = vm[0] * px + vm[4] * py + vm[8] * pz + vm[12];
    const vy = vm[1] * px + vm[5] * py + vm[9] * pz + vm[13];
    const vz = vm[2] * px + vm[6] * py + vm[10] * pz + vm[14];
    const w = rect.width;
    const h = rect.height;
    if (vz < -0.05) {
      const o = { x: 0, y: 0 };
      cam.worldToScreen(new Vec3(px, py, pz), o);
      if (o.x >= 0 && o.x <= w && o.y >= 0 && o.y <= h) return; // 在视口内，无需指示
    }
    // 屏幕方向：视空间 x 向右、视空间 y 向上（在相机后时同样指向相机侧）
    let dx = vx;
    let dy = -vy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) {
      dx = 0;
      dy = 1;
    } else {
      dx /= len;
      dy /= len;
    }
    const cx = w / 2;
    const cy = h / 2;
    const margin = 34;
    // 从视口中心沿 (dx,dy) 找到与内缩矩形边界的交点
    const tx = dx > 0 ? (cx - margin) / dx : dx < 0 ? -(cx - margin) / dx : Infinity;
    const ty = dy > 0 ? (cy - margin) / dy : dy < 0 ? -(cy - margin) / dy : Infinity;
    let t = Math.min(Math.abs(tx), Math.abs(ty));
    if (!Number.isFinite(t) || t <= 0) t = 0;
    const ax = cx + dx * t;
    const ay = cy + dy * t;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 183, 77, .95)';
    ctx.strokeStyle = 'rgba(20, 23, 28, .9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    // 箭头指向屏幕外方向
    const ang = Math.atan2(dy, dx);
    const size = 9;
    ctx.moveTo(ax + Math.cos(ang) * size, ay + Math.sin(ang) * size);
    ctx.lineTo(ax + Math.cos(ang + 2.4) * size, ay + Math.sin(ang + 2.4) * size);
    ctx.lineTo(ax + Math.cos(ang - 2.4) * size, ay + Math.sin(ang - 2.4) * size);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 拖动时实时显示当前坐标/大小/角度（「即时演算实际拖动位置」的数值反馈）
  function drawTooltip(center, sel, mode) {
    const vals = mode === 'rotate' ? sel.rotation : mode === 'scale' ? sel.scale : sel.position;
    const fmt = (v) => (Math.round(v * 100) / 100).toFixed(2);
    const title = mode === 'rotate' ? '旋转°' : mode === 'scale' ? '大小' : '位置';
    const text = `${title}   X ${fmt(vals[0])}   Y ${fmt(vals[1])}   Z ${fmt(vals[2])}`;
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 18;
    const x = center.x;
    const y = Math.max(18, center.y - 92);
    ctx.fillStyle = 'rgba(20, 23, 28, .9)';
    roundRect(ctx, x - w / 2, y - 12, w, 24, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, .16)';
    ctx.lineWidth = 1;
    roundRect(ctx, x - w / 2, y - 12, w, 24, 6);
    ctx.stroke();
    ctx.fillStyle = '#e6e9ef';
    ctx.fillText(text, x, y + 0.5);
  }

  function draw() {
    const rect = parent.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_MAX);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const L = layout();
    cached = L;
    drawCompass(L);
    const camEntity = getCamera();
    const cam = camEntity?.camera;
    const sel = getSelected();
    if (sel && cam) {
      const mode = getMode();
      // 线框在任何模式都显示；拖动中高亮
      const box = boxProjection({ sel, cam });
      drawWireframe(box, !!drag);
      if (L) {
        if (mode === 'rotate') drawRings(L);
        else drawAxes(L.center, L.axes, mode);
        if (drag) drawTooltip(L.center, sel, mode);
      } else {
        drawOffscreen(sel, rect, cam, camEntity.getPosition());
      }
      // 在视口内但投影在边缘外也画方向箭头（L 存在时检查）
      if (L) {
        const c = L.center;
        if (c.x < 0 || c.x > w || c.y < 0 || c.y > h) drawOffscreen(sel, rect, cam, camEntity.getPosition());
      }
    }
  }

  function loop() {
    if (disposed) return;
    draw();
    updateCursor();
    raf = requestAnimationFrame(loop);
  }

  function hitTest(clientX, clientY) {
    const L = cached ?? layout();
    if (!L || !getSelected()) return null;
    const mx = clientX - L.rect.left;
    const my = clientY - L.rect.top;
    const mode = getMode();
    if (mode === 'rotate') {
      let best = null;
      let bestD = 9;
      L.rings.forEach((ring, i) => {
        if (!ring.ok || ring.pts.length < 3) return;
        for (let k = 0; k < ring.pts.length; k += 1) {
          const a = ring.pts[k];
          const b = ring.pts[(k + 1) % ring.pts.length];
          const d = segDist(mx, my, a.x, a.y, b.x, b.y);
          if (d < bestD) { bestD = d; best = i; }
        }
      });
      return best;
    }
    let best = null;
    let bestD = HIT_PX;
    for (const ax of L.axes) {
      if (!ax.tip) continue;
      const dSeg = segDist(mx, my, L.center.x, L.center.y, ax.tip.x, ax.tip.y);
      const dx = ax.tip.x - L.center.x;
      const dy = ax.tip.y - L.center.y;
      const len = Math.max(1, Math.hypot(dx, dy));
      const lx = ax.tip.x + (dx / len) * LABEL_GAP;
      const ly = ax.tip.y + (dy / len) * LABEL_GAP;
      const dLabel = Math.max(0, Math.hypot(mx - lx, my - ly) - LABEL_R);
      const d = Math.min(dSeg, dLabel);
      if (d < bestD) { bestD = d; best = ax.id; }
    }
    return best;
  }

  function hover(clientX, clientY) {
    if (drag) return;
    const hit = hitTest(clientX, clientY);
    if (hit !== hoverAxis) {
      hoverAxis = hit;
      updateCursor();
    }
  }

  function beginDrag(axisId, pointerId, clientX, clientY) {
    const sel = getSelected();
    const L = cached ?? layout();
    const ax = AXES[axisId];
    if (!sel || !L || !ax) return false;
    const mode = getMode();
    const world = new Vec3(sel.position[0], sel.position[1], sel.position[2]);
    drag = {
      axis: axisId,
      mode,
      pointerId,
      startPos: [...sel.position],
      startRot: [...sel.rotation],
      startScale: [...sel.scale],
      startWorld: world,
      axisLen: L.axisLen,
    };
    if (mode === 'rotate') {
      drag.cx = L.center.x;
      drag.cy = L.center.y;
      const mx = clientX - L.rect.left;
      const my = clientY - L.rect.top;
      drag.startAngle = Math.atan2(my - drag.cy, mx - drag.cx);
    } else {
      const ray = rayFromScreen?.(clientX, clientY);
      drag.startT = ray ? axisParam(ray, world, ax.dir) : null;
      drag.startScreen = { x: clientX, y: clientY };
    }
    hoverAxis = axisId;
    updateCursor();
    return true;
  }

  const snapRound = (v, step) => (step > 0 ? Math.round(v / step) * step : v);

  function moveDrag(clientX, clientY) {
    if (!drag) return;
    const sel = getSelected();
    if (!sel) return;
    const ax = AXES[drag.axis];
    const snap = getSnap?.() || null;
    if (drag.mode === 'rotate') {
      const L = cached;
      if (!L) return;
      const mx = clientX - L.rect.left;
      const my = clientY - L.rect.top;
      const ang = Math.atan2(my - drag.cy, mx - drag.cx);
      let d = ang - drag.startAngle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const rot = [...drag.startRot];
      const step = snap?.rot > 0 ? snap.rot : 0;
      const raw = drag.startRot[drag.axis] + (d * 180) / Math.PI;
      rot[drag.axis] = +(step ? snapRound(raw, step) : raw).toFixed(1);
      onDrag({ rotation: rot });
      return;
    }
    const ray = rayFromScreen?.(clientX, clientY);
    const t = ray ? axisParam(ray, drag.startWorld, ax.dir) : null;
    let delta;
    if (t !== null && drag.startT !== null) {
      delta = t - drag.startT;
    } else {
      // 退化（射线与轴近乎平行）：按鼠标沿屏幕轴方向的位移换算世界长度
      const L = cached;
      if (!L || !ax.tip) return;
      const dx = ax.tip.x - L.center.x;
      const dy = ax.tip.y - L.center.y;
      const len = Math.hypot(dx, dy) || 1;
      const move = ((clientX - drag.startScreen.x) * dx + (clientY - drag.startScreen.y) * dy) / len;
      delta = (move / HANDLE_PX) * drag.axisLen;
    }
    if (drag.mode === 'translate') {
      const p = [
        drag.startPos[0] + ax.dir.x * delta,
        drag.startPos[1] + ax.dir.y * delta,
        drag.startPos[2] + ax.dir.z * delta,
      ];
      const step = snap?.pos > 0 ? snap.pos : 0;
      onDrag({ position: p.map((v) => +(step ? snapRound(v, step) : v).toFixed(4)) });
    } else if (drag.mode === 'scale') {
      const k = Math.max(0.02, 1 + delta / Math.max(drag.axisLen, 1e-4));
      const uniform = !!getUniform?.();
      const step = snap?.scale > 0 ? snap.scale : 0;
      const scale = [0, 1, 2].map((i) => {
        if (!uniform && i !== drag.axis) return drag.startScale[i];
        const raw = Math.max(0.001, drag.startScale[i] * k);
        return Math.max(0.001, +(step ? snapRound(raw, step) : raw).toFixed(4));
      });
      onDrag({ scale });
    }
  }

  function endDrag() {
    if (!drag) return;
    drag = null;
    hoverAxis = null;
    onCommit?.();
    updateCursor();
  }

  function destroy() {
    disposed = true;
    cancelAnimationFrame(raf);
    canvas.remove();
    parent.style.cursor = '';
  }

  raf = requestAnimationFrame(loop);

  return {
    hitTest,
    hover,
    beginDrag,
    moveDrag,
    endDrag,
    destroy,
    get isDragging() { return !!drag; },
    get draggingAxis() { return drag?.axis ?? null; },
  };
}
