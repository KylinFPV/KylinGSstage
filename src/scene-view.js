// 视角与视野控制：稳健构图（剔除离群点）、FOV 滑块、鱼眼（小行星）预设。
// 依赖：engine 导出的 Vec3、handle 上的 cameraManager（getter，加载完成后才有值）、bounds.js、
// fov.js（复用 KylinGSFPV 的鱼眼渐变与像素各向同性镜头参数）。
import { Vec3 } from '../engine/index.js';
import { FOV_LIMITS, VIEW_PRESETS, PLANET_DISTANCE_FACTOR } from './config.js';
import { measureBounds } from './bounds.js';
import { fisheyeForFov, fisheyeLens } from './fov.js';

export { fisheyeForFov };

function presetForFov(fov) {
  return VIEW_PRESETS.find((p) => Math.abs(p.fov - fov) <= 1)?.id ?? null;
}

export function createViewController({ viewer, onChange = () => {} }) {
  const app = viewer.app;
  const state = {
    fov: FOV_LIMITS.default,
    presetId: presetForFov(FOV_LIMITS.default),
    fisheye: 0,
    bounds: null,
  };

  const cameraManager = () => viewer.cameraManager ?? null;

  // 相机组件（投影矩阵补丁目标），首帧后才可安全缓存
  let cameraComp = null;
  function getCameraComp() {
    if (!cameraComp) cameraComp = app.root.findByName('camera')?.camera ?? null;
    return cameraComp;
  }

  // 鱼眼激活时把投影矩阵 p00/p11 换成像素各向同性的镜头参数（fov.js, fisheyeLens）：
  // 引擎按 p00/p11 分别推导水平/垂直鱼眼半视场，其原生透视矩阵在 k≠1 时会被挤压，
  // 超过 180° 后 p00 变负导致 y 轴塌缩。
  // 必须挂在 framerender（引擎 app.update 之后、render 之前）：
  // app.update 里的 applyCamera 每帧写入 cameraEntity.fov 及随视角变化的 near/far，
  // 会把投影矩阵标记为脏并在渲染时按原生透视重算；挂在 frameupdate（早于 app.update）
  // 会被同帧覆盖，导致 FOV 滑动闪动、拖动视角后鱼眼持续失效。
  function applyLens() {
    if (state.fisheye <= 0) return;
    const comp = getCameraComp();
    if (!comp) return;
    const aspect = comp.aspectRatio;
    const proj = comp.projectionMatrix; // 必要时先按新 fov/near/far 重算，再覆盖镜头值
    const lens = fisheyeLens(comp.fov, state.fisheye, aspect);
    proj.data[0] = lens.p00;
    proj.data[5] = lens.p11;
  }
  // 与 KylinGSFPV 的 applyLens 等价，但挂在 update 之后，确保补丁保留到本帧渲染
  app.on('framerender', applyLens);

  function applyFisheye(value) {
    state.fisheye = value;
    const gsplat = app.scene?.gsplat;
    const sky = app.scene?.sky;
    if (gsplat && gsplat.fisheye !== value) gsplat.fisheye = value;
    if (sky && sky.fisheye !== value) sky.fisheye = value;
    app.renderNextFrame = true;
  }

  function setFov(fov) {
    const f = Math.min(FOV_LIMITS.max, Math.max(FOV_LIMITS.min, Number(fov) || FOV_LIMITS.default));
    state.fov = f;
    state.presetId = presetForFov(f);
    cameraManager()?.setFov(f);
    applyFisheye(fisheyeForFov(f));
    onChange();
  }

  function measure() {
    state.bounds = measureBounds(app);
    return state.bounds;
  }

  // 以当前 FOV 对稳健包围盒取景；topDown 为正上方俯视（小行星预设用）
  function frame(topDown = false) {
    const bounds = state.bounds ?? measure();
    const cm = cameraManager();
    if (!bounds || !cm) return;
    // 用密集主体半径（coreRadius）而非逐轴稳健盒半径定相机距离：
    // 后者会被稀疏云雾/远景离群点拉大，把相机推离主体甚至推进云雾层里。
    const radius = bounds.coreRadius ?? Math.hypot(bounds.halfExtents.x, bounds.halfExtents.y, bounds.halfExtents.z);
    // 鱼眼激活时透视正弦不再适用；俯视/鱼眼取景按 PLANET_DISTANCE_FACTOR 倍主体半径，避免贴太近糊满屏
    const halfFov = Math.max(2, Math.min(80, state.fov / 2)) * Math.PI / 180;
    const distance = (topDown || state.fisheye > 0)
      ? Math.max(radius, 0.001) * PLANET_DISTANCE_FACTOR
      : Math.max(radius, 0.001) / Math.sin(halfFov);
    const dir = topDown
      ? new Vec3(0.001, 1, 0.001).normalize()
      : new Vec3(2, 1, 2).normalize();
    const position = new Vec3().copy(dir).mulScalar(distance).add(bounds.center);
    cm.setFov(state.fov); // 同步各控制器 fov，避免下一帧被控制器默认 fov 覆盖
    cm.camera.look(position, bounds.center);
    cm.snap();
    onChange();
  }

  // 聚焦到指定点（F 聚焦选中物体）：保持「相机→目标」方向，按目标半径与当前 FOV 定距离
  function focusOn(center, radius) {
    const cm = cameraManager();
    if (!cm || !center) return;
    const camPos = cm.camera.getPosition();
    const dir = new Vec3(camPos.x - center.x, camPos.y - center.y, camPos.z - center.z);
    if (dir.length() < 1e-4) dir.set(2, 1, 2);
    dir.normalize();
    const r = Math.max(Number(radius) || 0.01, 1e-3);
    const halfFov = Math.max(2, Math.min(80, state.fov / 2)) * Math.PI / 180;
    const dist = state.fisheye > 0
      ? r * PLANET_DISTANCE_FACTOR * 1.5
      : (r / Math.sin(halfFov)) * 1.5;
    const position = new Vec3().copy(dir).mulScalar(dist).add(center);
    cm.setFov(state.fov);
    cm.camera.look(position, center);
    cm.snap();
    onChange();
  }

  // 预设：小行星需要俯视重新构图；其余仅改 FOV，不打断当前视角
  function applyPreset(id) {
    const preset = VIEW_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    state.presetId = preset.id;
    setFov(preset.fov);
    if (preset.topView) frame(true);
  }

  let initialPose;
  function reset() {
    if (initialPose) init(initialPose);
  }

  // Keep automatic framing available via the framing controls, independently of startup.
  function init(opening) {
    initialPose = opening;
    const cm = cameraManager();
    if (!cm) return;
    setFov(FOV_LIMITS.default);
    cm.camera.position.set(...opening.position);
    cm.camera.angles.set(0, opening.yaw, 0);
    cm.camera.distance = opening.distance;
    cm.snap();
    onChange();
  }

  return {
    get fov() { return state.fov; },
    get presetId() { return state.presetId; },
    get fisheye() { return state.fisheye; },
    get bounds() { return state.bounds; },
    measure,
    setFov,
    frame,
    focusOn,
    applyPreset,
    reset,
    init,
  };
}
