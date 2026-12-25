// 主逻辑：viewer 生命周期、相机模式、FOV/鱼眼预设、检查点、3D 物体编辑模式、截图、场景切换。
// 依赖方向：app.js -> config.js / store.js / scene-view.js / objects.js（单向）。
import { APP_VERSION, ENGINE_MODULE, DEFAULTS, FOV_LIMITS, VIEW_PRESETS, SNAP, baseSettings } from './config.js';
import { fileSceneKey, offerLegacyCopy, remoteSceneKey, sceneFileUrl, sceneRequests, selectScene } from './scene-session.js';
import { CHANGELOG } from './changelog.js';
import { Vec3 } from '../engine/index.js';
import {
  loadCheckpoints, saveCheckpoints, loadObjects, saveObjects, exportScene, parseScene, objectsToCsv, parseObjectsCsv,
} from './store.js';
import { createObjectsManager, TYPES, PALETTE } from './objects.js';
import { createViewController } from './scene-view.js';
import { parseSceneId, resolveSupersplatScene, readSceneLinkSkybox } from './supersplat.js';
import { parseZtxId, resolveZtxSog, fetchZtxSog, ZtxError } from './zhitianxia.js';
import { initCsignDecoder, decodeCsign } from '../assets/zhitianxia/csign-decoder.js';
import { createGizmo } from './gizmo.js';
import { installSkyIntroChunks } from './fpv/sky-intro.js';
import { openingPose } from './opening.js';
import { installSceneIntro } from './scene-intro.js';

const $ = (id) => document.getElementById(id);
const params = new URL(location.href).searchParams;
const requests = sceneRequests();
const localUrl = sceneFileUrl();

// 单文件 HTML 离线版（tools/build-single.mjs 注入 window.__KYLIN_SINGLE__：内联引擎/wasm/天空盒，且不加载默认 demo 场景）；
// 本地服务版为 null，行为与原来一致
const SINGLE = (typeof window !== 'undefined' && window.__KYLIN_SINGLE__) || null;
async function loadEngine() {
  return SINGLE?.engine ?? import(ENGINE_MODULE);
}

const DEFAULT_SKYBOX = SINGLE?.skyboxUrl ?? DEFAULTS.skyboxUrl;

const state = {
  viewer: null,
  introCleanup: null,
  view: null,
  objects: null,
  gizmo: null,
  gizmoMode: 'translate', // 'translate' 位置 | 'scale' 大小 | 'rotate' 旋转
  objChecked: new Set(),  // 列表勾选（批量导出 / Shift 多选）
  history: { undo: [], redo: [] }, // 3D 物体快照式撤销/重做栈
  axisLock: null,         // X/Y/Z 轴锁（整物体拖动时只沿该轴移动）
  snap: false,            // 吸附开关：位置/缩放/旋转按步进对齐
  uniformScale: false,    // 等比缩放开关：拖任一轴三轴同步缩放
  contentUrl: params.get('content') ?? (SINGLE?.single ? null : DEFAULTS.contentUrl),
  contentFilename: params.get('contentFilename') ?? null,
  collisionUrl: null,         // SuperSplat 场景附带的碰撞体（scene.voxel.json）
  supersplatId: null,         // 当前加载的 SuperSplat 场景 ID（本地文件打开时清空）
  ztxId: null,                // 当前加载的知天下作品 ID（本地文件打开时清空）
  ztxContents: null,          // 知天下 SOG 的 ArrayBuffer（传给引擎 contents，跳过二次 fetch）
  ztxRotation: null,          // 知天下模型的朝向（欧拉角，度）：替代引擎对 SOG 默认的 (0,0,180) 翻转
  ztxCamera: null,            // 知天下作品的默认相机（position/target/fov）：首次打开按它取景，与知天下一致
  ssCamera: null,             // SuperSplat 场景的默认相机（settings.json cameras[0].initial / camera）：与 SuperSplat 打开时一致
  pendingScene: params.get('scene'), // ?scene=<ID> 深链启动时自动加载
  pendingZtx: params.get('ztx'),     // ?ztx=<ID> 深链启动时自动加载
  ssLoading: false,
  sourceSkyboxUrl: null,
  explicitSkyboxUrl: params.get('skybox') || null,
  fileKey: null,
  sceneKey: '',
  checkpoints: [],
  bgIndex: 0,
  subscriptions: [],
  held: null,
  tourTimer: null,
  placing: false,
  editMode: false,
  objectsVisible: true,
  flySpeed: 4,
  perfBeforeFisheye: null, // 进入鱼眼前记录性能模式偏好，退出鱼眼后恢复
  placeColor: PALETTE[0],
  loadingObjects: false,
  viewInited: false,
  initTimer: null,
  drag: null,
  down: null,
};

const BACKGROUNDS = [
  { label: '自动天空盒', automatic: true },
  { label: '默认天空盒', skyboxUrl: DEFAULT_SKYBOX },
  { label: '深色', skyboxUrl: null, color: [0.05, 0.07, 0.1] },
  { label: '浅灰', skyboxUrl: null, color: [0.62, 0.64, 0.67] },
];

function showError(err) {
  $('error').textContent = err?.message ?? String(err);
  console.error(err);
}
function clearError() { $('error').textContent = ''; }

function run(action) {
  if (!state.viewer) return;
  clearError();
  try {
    Promise.resolve(action()).catch(showError);
  } catch (err) {
    showError(err);
  }
}

function sceneKeyOf(url, filename) {
  return filename || url.split('?')[0].split('/').pop() || 'default';
}

function unsubAll() {
  for (const s of state.subscriptions) s.off();
  state.subscriptions = [];
}

// 读当前相机位姿，构造一个检查点（与 settings.annotations 结构一致）
function captureCheckpoint(title) {
  const cam = state.viewer.app.root.findByName('camera');
  const pos = cam.getPosition();
  const fwd = cam.forward;
  const fov = cam.camera.fov;
  const depth = 2.0; // 仅用于确定 orbit 焦点深度；相机位置保持不变
  const target = [pos.x + fwd.x * depth, pos.y + fwd.y * depth, pos.z + fwd.z * depth];
  return {
    position: target,
    title: title || `检查点 ${state.checkpoints.length + 1}`,
    text: '',
    camera: {
      initial: {
        position: [pos.x, pos.y, pos.z],
        target,
        fov,
      },
    },
  };
}

// 以 state.checkpoints 为唯一数据源；viewer.annotations 与之同步，避免重复 splice。
function syncAnnotations() {
  if (!state.viewer) return;
  const ann = state.viewer.annotations;
  ann.splice(0, ann.length, ...state.checkpoints);
  state.viewer.state.selectedAnnotation = null;
}

function renderCheckpoints() {
  const list = $('cp-list');
  list.innerHTML = '';
  if (!state.checkpoints.length) {
    const li = document.createElement('li');
    li.id = 'cp-empty';
    li.textContent = '暂无检查点';
    list.appendChild(li);
    return;
  }
  state.checkpoints.forEach((cp, i) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'cp-name';
    name.textContent = `${i + 1}. ${cp.title || '检查点'}`;
    name.title = '点击跳转到该视角';
    name.onclick = () => run(() => state.viewer.selectAnnotation(i));
    const del = document.createElement('button');
    del.className = 'cp-del';
    del.textContent = '删除';
    del.onclick = () => {
      state.checkpoints.splice(i, 1);
      syncAnnotations();
      saveCheckpoints(state.sceneKey, state.checkpoints);
      renderCheckpoints();
    };
    li.append(name, del);
    list.appendChild(li);
  });
}

// —— 3D 物体撤销 / 重做（快照式，栈上限 120）——
function snapshotObjects() {
  return JSON.stringify(state.objects?.serialize() ?? []);
}

function syncHistoryButtons() {
  const h = state.history;
  $('btn-obj-undo').disabled = !h.undo.length;
  $('btn-obj-redo').disabled = !h.redo.length;
}

// 在改动数据之前调用：记录当前快照并清空重做栈（与栈顶相同则不重复压入）
function pushHistory() {
  if (!state.objects) return;
  const cur = snapshotObjects();
  const h = state.history;
  if (h.undo[h.undo.length - 1] !== cur) h.undo.push(cur);
  if (h.undo.length > 120) h.undo.shift();
  h.redo.length = 0;
  syncHistoryButtons();
}

function restoreHistory(json) {
  if (!state.objects) return;
  state.loadingObjects = true;
  try {
    state.objects.load(JSON.parse(json));
  } finally {
    state.loadingObjects = false;
  }
  persistObjects();
  renderObjects();
  syncHistoryButtons();
}

function undoObjects() {
  const h = state.history;
  if (!state.objects || !h.undo.length) return;
  const cur = snapshotObjects();
  let prev;
  while (h.undo.length) {
    const top = h.undo.pop();
    if (top !== cur) { prev = top; break; }
  }
  if (prev === undefined) { syncHistoryButtons(); return; }
  h.redo.push(cur);
  restoreHistory(prev);
}

function redoObjects() {
  const h = state.history;
  if (!state.objects || !h.redo.length) return;
  const cur = snapshotObjects();
  let next;
  while (h.redo.length) {
    const top = h.redo.pop();
    if (top !== cur) { next = top; break; }
  }
  if (next === undefined) { syncHistoryButtons(); return; }
  h.undo.push(cur);
  restoreHistory(next);
}

// —— 视角/FOV 状态联动 ——
// 放置新物体依赖「物体编辑」模式；选中/拖动/手柄修改在普通浏览与飞行视角同样可用（FOV ≤ 120°）
function objectsUsable() {
  return !!(isReady() && state.editMode && state.view && state.view.fisheye <= 0);
}
function objectsInteractable() {
  return !!(isReady() && state.view && state.view.fisheye <= 0);
}

function syncObjectLock() {
  const usable = objectsUsable();
  const editing = !!(isReady() && state.editMode);
  $('objects-section').classList.toggle('locked', !usable);
  if (!usable && state.placing) setPlacing(false);
  $('obj-type').disabled = !usable;
  $('btn-place-mode').disabled = !usable;
  $('btn-place-center').disabled = !usable;
  $('btn-obj-clear').disabled = !editing;
  $('btn-obj-del').disabled = !editing;
}

// 鱼眼使用引擎排序绘制路径；性能模式（随机累积渲染）不支持鱼眼投影，鱼眼激活期间自动关闭并在退出后恢复
function syncFisheyePerformance(fisheye) {
  const vs = state.viewer?.state;
  if (!vs) return;
  if (fisheye > 0) {
    if (state.perfBeforeFisheye === null) {
      state.perfBeforeFisheye = !!vs.performanceMode;
      if (vs.performanceMode) vs.performanceMode = false;
    }
  } else if (state.perfBeforeFisheye !== null) {
    if (state.perfBeforeFisheye) vs.performanceMode = true;
    state.perfBeforeFisheye = null;
  }
}

let previewFade;
let lastFov = FOV_LIMITS.default;
function hideFovPreview() {
  previewFade?.cancel();
  previewFade = undefined;
  $('fov-preview').hidden = true;
}
function showFovPreview(fov) {
  const bar = $('fov-preview');
  const range = bar.querySelector('input');
  range.min = String(FOV_LIMITS.min);
  range.max = String(FOV_LIMITS.max);
  range.value = String(fov);
  bar.querySelector('output').textContent = fov + '°';
  previewFade?.cancel();
  bar.hidden = false;
  const animation = bar.animate([{ opacity: 1 }, { opacity: 0 }], {
    delay: 2000, duration: 300, fill: 'forwards'
  });
  previewFade = animation;
  animation.onfinish = () => { if (previewFade === animation) hideFovPreview(); };
}

function onViewChange() {
  const v = state.view;
  if (!v) return;
  const fov = Math.round(v.fov);
  if (fov !== lastFov) showFovPreview(fov);
  lastFov = fov;
  const slider = $('fov-slider');
  if (slider.value !== String(fov)) slider.value = String(fov);
  $('fov-value').textContent = `${fov}°`;
  for (const btn of document.querySelectorAll('button.preset')) {
    btn.classList.toggle('active', btn.dataset.preset === v.presetId);
  }
  const fisheye = v.fisheye > 0;
  $('fov-note').hidden = !fisheye;
  if (fisheye && state.editMode) setEditMode(false); // 鱼眼下拾取错位，仅退出编辑；物体仍保留显示
  syncFisheyePerformance(fisheye);
  state.objects?.setFisheye(v.fisheye);
  syncObjectLock();
  updateHud();
}

// —— 3D 物体 UI ——
function setField(id, value) {
  const el = $(id);
  if (document.activeElement !== el) el.value = value;
}

// 只刷新选中物体编辑器字段（拖动中每帧调用，避免重建列表 DOM 卡顿）
function updateObjectEditorFields() {
  const mgr = state.objects;
  const sel = mgr?.get(mgr.selectedId);
  const editor = $('obj-editor');
  editor.hidden = !sel;
  if (!sel) return;
  setField('obj-name', sel.name);
  ['p', 'r', 's'].forEach((prefix, group) => {
    const arr = [sel.position, sel.rotation, sel.scale][group];
    ['x', 'y', 'z'].forEach((axis, i) => {
      setField(`obj-${prefix}${axis}`, Number(arr[i].toFixed(3)));
    });
  });
  setField('obj-edit-color', sel.color);
  $('obj-opacity').value = sel.opacity;
  $('obj-edit-color').disabled = sel.type === 'axes';
}

// 列表名称双击行内改名（回车/失焦提交，Esc 取消）
function startRename(rec, nameEl) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'obj-rename';
  input.value = rec.name;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const next = input.value.trim();
    if (commit && next && next !== rec.name) {
      pushHistory();
      state.objects.update(rec.id, { name: next });
    } else renderObjects();
  };
  input.onblur = () => finish(true);
  input.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  };
  input.onclick = (e) => e.stopPropagation();
}

function renderObjects() {
  const mgr = state.objects;
  const list = $('obj-list');
  list.innerHTML = '';
  const items = mgr ? mgr.list() : [];
  // 清理已删除物体的勾选状态
  const ids = new Set(items.map((r) => r.id));
  for (const id of [...state.objChecked]) if (!ids.has(id)) state.objChecked.delete(id);
  if (!items.length) {
    const li = document.createElement('li');
    li.id = 'obj-empty';
    li.textContent = '暂无 3D 物体';
    list.appendChild(li);
  }
  items.forEach((rec) => {
    const li = document.createElement('li');
    if (rec.id === mgr.selectedId) li.className = 'selected';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.className = 'obj-chk';
    chk.title = '勾选后「导出 CSV」只导出勾选物体';
    chk.checked = state.objChecked.has(rec.id);
    chk.onchange = () => {
      if (chk.checked) state.objChecked.add(rec.id);
      else state.objChecked.delete(rec.id);
    };
    chk.onclick = (e) => e.stopPropagation();
    const dot = document.createElement('span');
    dot.className = 'obj-dot';
    dot.style.background = rec.type === 'axes' ? '#69f0ae' : rec.color;
    const name = document.createElement('span');
    name.className = 'obj-name';
    name.textContent = rec.name;
    name.title = '点击选中 · 双击改名';
    name.onclick = () => mgr.select(rec.id);
    name.ondblclick = () => startRename(rec, name);
    const del = document.createElement('button');
    del.className = 'obj-del';
    del.textContent = '删除';
    del.onclick = () => mgr.remove(rec.id);
    li.append(chk, dot, name, del);
    list.appendChild(li);
  });
  updateObjectEditorFields();
  syncHistoryButtons();
}

function persistObjects() {
  if (state.loadingObjects || !state.objects) return;
  saveObjects(state.sceneKey, state.objects.serialize());
}

// 引擎在 WebGL 上下文重建等情况下 progress 已到 100 但 loaded 事件可能不触发；
// 以两者任一为就绪条件，避免界面卡在「加载中」且按钮不可用。
function isReady() {
  const vs = state.viewer?.state;
  return !!(vs && (vs.loaded || vs.progress >= 100));
}

function updateEditTip() {
  const lock = state.axisLock ? ` · 轴锁 ${state.axisLock.toUpperCase()}` : '';
  $('edit-tip').textContent = `编辑 · 点击选中 · 拖坐标轴/物体移动${lock} · G 位置 / R 旋转 / S 大小 · F 聚焦 · Ctrl+D 复制 · Ctrl+Z 撤销 · Esc 退出`;
}

function setPlacing(on) {
  const enabled = !!on && objectsUsable();
  state.placing = enabled;
  $('btn-place-mode').classList.toggle('active', enabled);
  $('viewport').classList.toggle('placing', enabled);
  $('place-tip').hidden = !enabled;
  $('edit-tip').hidden = !state.editMode || enabled;
}

// 独立编辑模式：专用于添加、选择、拖动、修改 3D 物体；普通浏览相机交互不受影响
function setEditMode(on) {
  const enabled = !!on && isReady();
  if (enabled === state.editMode) return;
  state.editMode = enabled;
  if (!enabled) {
    state.gizmo?.endDrag?.();
    state.drag = null;
    state.down = null;
    state.axisLock = null;
    $('viewport').classList.remove('dragging-obj');
    // 保留当前选中物体：退出编辑模式后仍可在正常浏览/飞行视角看到三轴手柄与线框
    setPlacing(false);
  } else {
    updateEditTip();
  }
  $('btn-edit-mode').classList.toggle('active', enabled);
  $('edit-tip').hidden = !enabled || state.placing;
  $('viewport').classList.toggle('editing', enabled);
  syncObjectLock();
  updateHud();
}

function addObjectAt(surface) {
  const type = $('obj-type').value;
  const size = state.objects.scale * 0.04;
  const scale = [size, size, size];
  const half = size * 0.5;
  const n = surface.normal ?? { x: 0, y: 1, z: 0 };
  const p = surface.position;
  const position = [p.x + n.x * half, p.y + n.y * half, p.z + n.z * half];
  pushHistory();
  return state.objects.add({ type, color: state.placeColor, scale, position });
}

// —— 拖动移动物体：沿过物体中心、垂直于相机视线的屏幕平面移动 ——
function startDrag(e, id) {
  const mgr = state.objects;
  const rec = mgr.get(id);
  const cam = state.viewer.app.root.findByName('camera');
  if (!rec || !cam) return false;
  const fwd = cam.forward;
  const normal = { x: fwd.x, y: fwd.y, z: fwd.z };
  const plane = { x: rec.position[0], y: rec.position[1], z: rec.position[2] };
  const hit = mgr.intersectPlane(e.clientX, e.clientY, plane, normal);
  if (!hit) return false;
  state.drag = {
    pointerId: e.pointerId,
    id: rec.id,
    normal,
    plane,
    startHit: { x: hit.x, y: hit.y, z: hit.z },
    startPos: [...rec.position],
  };
  $('viewport').classList.add('dragging-obj');
  return true;
}

function moveDrag(e) {
  const d = state.drag;
  if (!d || e.pointerId !== d.pointerId) return;
  const hit = state.objects.intersectPlane(e.clientX, e.clientY, d.plane, d.normal);
  if (!hit) return;
  let dx = hit.x - d.startHit.x;
  let dy = hit.y - d.startHit.y;
  let dz = hit.z - d.startHit.z;
  // 轴锁（X / Y / Z 键切换）：整物体拖动只保留该轴分量
  if (state.axisLock) {
    const axisIndex = { x: 0, y: 1, z: 2 }[state.axisLock];
    [dx, dy, dz] = [dx, dy, dz].map((v, i) => (i === axisIndex ? v : 0));
  }
  let position = [d.startPos[0] + dx, d.startPos[1] + dy, d.startPos[2] + dz];
  // 吸附：按场景跨度步进对齐到网格
  if (state.snap && state.objects.scale > 0) {
    const step = state.objects.scale * SNAP.posFactor;
    position = position.map((v) => Math.round(v / step) * step);
  }
  state.objects.update(d.id, { position }, { persist: false });
}

// F 聚焦选中物体：切回环绕视角并保持当前观察方向靠近物体
function focusSelected() {
  const mgr = state.objects;
  const rec = mgr?.get(mgr.selectedId);
  if (!rec || !state.view) return;
  if (state.viewer?.state.cameraMode !== 'orbit') state.viewer.state.cameraMode = 'orbit';
  const center = new Vec3(rec.position[0], rec.position[1], rec.position[2]);
  const radius = Math.max(rec.scale[0], rec.scale[1], rec.scale[2]) * 0.7;
  state.view.focusOn(center, radius);
}

function endDrag(e) {
  if (!state.drag || e.pointerId !== state.drag.pointerId) return;
  state.drag = null;
  $('viewport').classList.remove('dragging-obj');
  state.objects?.commit();
}

function updateHud() {
  const v = state.viewer;
  if (!v) return;
  const { state: vs } = v;
  const ready = isReady();
  const pct = Math.round(vs.progress);
  $('progress-bar').style.width = `${pct}%`;
  const modeText = { orbit: '环绕视角', fly: '飞行漫游', walk: '步行漫游', anim: '动画' }[vs.cameraMode] ?? vs.cameraMode;
  $('status').textContent = `${ready ? '就绪' : '加载中'} · ${modeText} · ${pct}%`;
  for (const btn of document.querySelectorAll('button.mode')) {
    btn.classList.toggle('active', btn.dataset.mode === vs.cameraMode);
  }
  $('btn-edit-mode').disabled = !ready;
  $('btn-frame').disabled = !ready;
  $('btn-reset').disabled = !ready;
  $('btn-screenshot').disabled = !ready;
  $('btn-add-cp').disabled = !ready;
  if (!ready && state.placing) setPlacing(false);
  if (!ready && state.editMode) setEditMode(false);
  document.querySelector('button.mode[data-mode="walk"]').disabled = !vs.walkAllowed;
  $('move-pad').hidden = !(ready && (vs.cameraMode === 'fly' || vs.cameraMode === 'walk'));
  $('fly-speed-group').hidden = vs.cameraMode !== 'fly';
  $('chk-perf').checked = !!vs.performanceMode;
  syncObjectLock();
}

// 首次就绪：用稳健包围盒取景（避免离群点把相机推远），并同步物体尺度。
// 注意 progress 到 100 时相机管理器与 splat 数据可能尚未就绪，失败则稍后重试。
function tryInitView() {
  if (state.viewInited || !state.view) return true;
  if (!isReady() || !state.viewer?.cameraManager) return false;
  const camera = state.ztxCamera ?? state.ssCamera;
  const bounds = state.view.measure();
  state.viewInited = true;
  // 相机管理器可能晚于 createViewer 才初始化并改写初始模式（anim/fly），首次就绪时统一回环绕
  if (!['orbit', 'walk'].includes(state.viewer.state.cameraMode)) {
    state.viewer.state.cameraMode = 'orbit';
  }
  if (bounds) state.objects?.refreshScale(bounds.span);
  state.view.init(openingPose(camera));
  syncObjectLock();
  return true;
}

function stopInitTimer() {
  if (state.initTimer) { clearInterval(state.initTimer); state.initTimer = null; }
}

function bindViewerEvents() {
  const { events, state: vs } = state.viewer;
  const keys = [
    'loaded', 'progress', 'cameraMode', 'walkAllowed', 'performanceMode', 'selectedAnnotation',
  ];
  state.subscriptions = keys.map((k) => events.on(`${k}:changed`, () => {
    // 场景带默认动画轨道时，noanim 只暂停播放，初始仍停在 anim；加载后改为环绕视角
    if (isReady() && vs.cameraMode === 'anim') vs.cameraMode = 'orbit';
    if (!tryInitView() && !state.initTimer) {
      let tries = 0;
      state.initTimer = setInterval(() => {
        tries += 1;
        if (tryInitView() || tries > 150) stopInitTimer();
      }, 200);
    }
    updateHud();
    if (k === 'selectedAnnotation') renderCheckpoints();
  }));
}

// 把知天下模型的朝向设到场景的 gsplat 实体上。引擎在 createViewer 之后才异步建立该实体（SOG 解析完才 addChild）
// 并默认加 (0,0,180) 翻转，所以实体一插入就改欧拉角，赶在首次取景测量（tryInitView → measure）之前
function applyZtxRotation(viewer, rotation) {
  if (!viewer || !rotation) return;
  const root = viewer.app?.root;
  if (!root) return;
  const set = (ent) => ent.setLocalEulerAngles(rotation[0], rotation[1], rotation[2]);
  const live = () => state.viewer === viewer; // 已被新的加载替换就不再等
  const now = root.findByName('gsplat');
  if (now) { set(now); return; }
  const onInsert = (node) => {
    if (!live()) { root.off('childinsert', onInsert); return; }
    if (node?.name !== 'gsplat') return;
    set(node);
    root.off('childinsert', onInsert);
  };
  root.on('childinsert', onInsert);
  setTimeout(() => root.off('childinsert', onInsert), 60000);
}

function beginLoad(online) {
  const current = requests.begin();
  state.introCleanup?.();
  state.introCleanup = null;
  state.ssLoading = online;
  $('online-loading').hidden = !online;
  $('online-load-text').textContent = online ? '加载场景…' : '';
  $('btn-ss-load').disabled = online;
  $('btn-skybox').disabled = true;
  if (!online) {
    $('ss-dialog').hidden = true;
    setSsProgress(null);
    setSsError('');
  }
  return current;
}

function endLoad(current) {
  if (!current()) return;
  state.ssLoading = false;
  $('online-loading').hidden = true;
  $('online-load-text').textContent = '';
  $('btn-ss-load').disabled = false;
  $('btn-skybox').disabled = false;
}

function mountViewer(current = requests.begin(), source = null) {
  return requests.run(current, () => mountCurrent(current, source));
}

async function mountCurrent(current, source) {
  const newScene = !!source || !state.viewer;
  state.introCleanup?.();
  state.introCleanup = null;
  stopTour();
  stopInitTimer();
  setPlacing(false);
  setEditMode(false);
  if (state.viewer) {
    state.viewer.destroy();
    state.viewer = null;
    unsubAll();
  }
  // A background-only remount keeps its existing URL. A different source owns a fresh one.
  if (source) {
    const url = localUrl.replace(source.file);
    Object.assign(state, {
      supersplatId: source.supersplatId ?? null, ssCamera: source.ssCamera ?? null,
      ztxId: source.ztxId ?? null, ztxContents: source.ztxContents ?? null,
      ztxRotation: source.ztxRotation ?? null, ztxCamera: source.ztxCamera ?? null,
      collisionUrl: source.collisionUrl ?? null, fileKey: source.fileKey ?? null,
      contentUrl: url ?? source.contentUrl, contentFilename: source.contentFilename,
      sourceSkyboxUrl: source.sourceSkyboxUrl ?? null,
      bgIndex: 0,
    });
    if (!source.fromUrl) state.explicitSkyboxUrl = null;
  }
  state.gizmo?.destroy();
  state.gizmo = null;
  state.objects = null;
  hideFovPreview();
  lastFov = FOV_LIMITS.default;
  state.view = null;
  state.drag = null;
  state.down = null;
  state.viewInited = false;
  state.axisLock = null;
  state.perfBeforeFisheye = null;
  state.history = { undo: [], redo: [] };
  state.sceneKey = state.ztxId ? remoteSceneKey('ztx', state.ztxId)
    : state.supersplatId ? remoteSceneKey('supersplat', state.supersplatId)
    : state.fileKey ?? sceneKeyOf(state.contentUrl, state.contentFilename);
  state.checkpoints = loadCheckpoints(state.sceneKey);
  $('status').textContent = '加载中…';
  clearError();
  $('fov-note').hidden = true;

  const bg = BACKGROUNDS[state.bgIndex];
  const skyboxUrl = bg.automatic ? (state.explicitSkyboxUrl ?? state.sourceSkyboxUrl ?? DEFAULT_SKYBOX) : bg.skyboxUrl;
  const fallbackSkyboxUrl = skyboxUrl && skyboxUrl !== DEFAULT_SKYBOX ? DEFAULT_SKYBOX : undefined;
  $('btn-skybox').textContent = `背景: ${bg.label}`;
  const settings = baseSettings(skyboxUrl, [...state.checkpoints], bg.color ?? [0.05, 0.07, 0.1]);
  const options = {
    container: $('viewport'),
    installSkyIntro: installSkyIntroChunks,
    ui: false,
    contentUrl: state.contentUrl,
    contentFilename: state.contentFilename ?? undefined,
    contents: state.ztxContents ?? undefined,
    settings,
    skyboxUrl: skyboxUrl ?? undefined,
    fallbackSkyboxUrl,
    collisionUrl: state.collisionUrl ?? undefined,
    renderer: params.has('webgl') ? 'webgl' : DEFAULTS.renderer,
    noanim: true,
    lang: 'zh-CN',
    // 单文件版把 gsaf / zstd 解码器 wasm 以 blob URL 内联传入，避免 file:// 相对路径 fetch
    gsafDecoderUrl: SINGLE?.gsafDecoderUrl,
    zstdDecoderUrl: SINGLE?.zstdDecoderUrl,
  };
  try {
    const engine = await loadEngine();
    if (!current()) return false;
    const viewer = await engine.createViewer(options);
    if (!current()) { viewer.destroy(); return false; }
    state.viewer = viewer;
  } catch (err) {
    if (!current()) return false;
    showError(`加载失败：${err.message}。若浏览器不支持 WebGPU，可在网址后加 ?webgl 重试。`);
    return false;
  }
  // 知天下模型的朝向：引擎在 createViewer 之后才异步建立 gsplat 实体并默认加 (0,0,180) 翻转
  //（SuperSplat 约定：除 spz / lcc2 外都按 -Y up 处理）；知天下自带 modelRotate，不套上去正立的模型就会被翻倒
  //（4l1qyr02 恰是 [0,0,180] 所以本来正常，jlg97gxq / 8lyp4mzl 会上下颠倒）
  applyZtxRotation(state.viewer, state.ztxRotation);
  if (newScene) state.introCleanup = installSceneIntro(state.viewer, openingPose(state.ztxCamera ?? state.ssCamera));
  // 去掉引擎默认的自动旋转动画轨道 / 初始飞行模式，统一固定为环绕视角
  if (state.viewer.state.cameraMode !== 'walk') state.viewer.state.cameraMode = 'orbit';
  state.viewer.setFlySpeed?.(state.flySpeed);
  state.view = createViewController({ viewer: state.viewer, onChange: onViewChange });
  state.objects = createObjectsManager({
    app: state.viewer.app,
    onChange: (opts) => {
      if (opts?.persist === false) updateObjectEditorFields(); // 拖动中只刷新数值，不重建列表
      else { renderObjects(); persistObjects(); }
    },
  });
  state.gizmo = createGizmo({
    parent: $('viewport'),
    getCamera: () => state.viewer?.app?.root.findByName('camera') ?? null,
    getSelected: () => {
      const rec = state.objects?.get(state.objects.selectedId);
      // 选中物体后任意相机模式都显示操作手柄与坐标轴（鱼眼拾取错位时隐藏）
      return rec && state.view?.fisheye <= 0 ? rec : null;
    },
    getMode: () => state.gizmoMode,
    getSnap: () => (state.snap && state.objects ? {
      pos: Math.max(1e-4, (state.objects.scale || 1) * SNAP.posFactor),
      scale: SNAP.scale,
      rot: SNAP.rot,
    } : null),
    getUniform: () => state.uniformScale,
    rayFromScreen: (x, y) => state.objects?.screenRay(x, y) ?? null,
    onDrag: (patch) => {
      const id = state.objects?.selectedId;
      if (id) state.objects.update(id, patch, { persist: false });
    },
    onCommit: () => state.objects?.commit(),
  });
  state.loadingObjects = true;
  try {
    state.objects.load(loadObjects(state.sceneKey));
  } finally {
    state.loadingObjects = false;
  }
  bindViewerEvents();
  renderCheckpoints();
  renderObjects();
  syncHistoryButtons();
  updateHud();
  return true;
}

// —— SuperSplat 场景 ID / 链接加载（CDN 直连，口径对齐 KylinGSFPV）——
// 把当前场景写进地址栏：scene=<ID> / ztx=<ID> 深链；切到本地文件时清掉，保留其它参数（如 ?webgl）
function setSceneQuery(id, kind = 'supersplat', linkSkyboxUrl = null) {
  try {
    const url = new URL(location.href);
    selectScene(url.searchParams, kind, id);
    if (!state.explicitSkyboxUrl) url.searchParams.delete('skybox');
    if (linkSkyboxUrl) url.searchParams.set('sourceSkybox', linkSkyboxUrl);
    else url.searchParams.delete('sourceSkybox');
    history.replaceState(null, '', url);
  } catch { /* 地址栏不可写时忽略 */ }
}

function supersplatErrorMessage(err) {
  const messages = {
    'invalid-link': '不是有效的 SuperSplat 场景 ID 或链接（示例：39e63ce9 或 https://superspl.at/scene/39e63ce9）',
    'not-found': '未找到该 SuperSplat 场景（ID 不存在或未公开）',
    'network': '访问 SuperSplat CDN 失败，请检查网络后重试',
    'unsupported': '该场景为 GSAF 动画格式（scene.gsaf），KylinGSstage 暂不支持',
    'broken': '该场景目录中没有可打开的点云文件（支持 lod-meta.json / meta.json / scene.compressed.ply）',
  };
  return messages[err?.code] ?? `加载失败：${err?.message ?? err}`;
}

let ssMode = 'supersplat';
function setSsMode(mode) {
  ssMode = mode;
  if (mode === 'ztx') {
    $('ss-sub').textContent = '知天下作品 ID / 链接';
    $('ss-hint').innerHTML = '粘贴知天下作品 ID 或链接，例如 <code>jlg97gxq</code>、<code>https://3d.explorerglobal.cn/model/jlg97gxq</code>。从知天下公开接口获取 SOG 并加载；加载后也可用 <code>?ztx=&lt;ID&gt;</code> 直接打开。';
    $('ss-input').placeholder = '知天下作品 ID 或链接';
    $('btn-ss-load').title = '解析并从知天下加载 SOG';
  } else {
    $('ss-sub').textContent = '按场景 ID / 链接';
    $('ss-hint').innerHTML = '粘贴 SuperSplat 场景 ID 或链接，例如 <code>39e63ce9</code>、<code>https://superspl.at/scene/39e63ce9</code> 或 <code>https://superspl.at/view?id=39e63ce9</code>。点云从 SuperSplat 公共 CDN 直接加载，版本目录自动识别；加载后也可用 <code>?scene=&lt;ID&gt;</code> 直接打开。';
    $('ss-input').placeholder = '场景 ID 或链接';
    $('btn-ss-load').title = '解析并从 SuperSplat CDN 加载场景';
  }
}

function setSsProgress(text) {
  const el = $('ss-status');
  el.textContent = text ?? '';
  el.hidden = !text;
  if (text && state.ssLoading) $('online-load-text').textContent = text;
}

function setSsError(text) {
  const el = $('ss-error');
  el.textContent = text ?? '';
  el.hidden = !text;
}

// 解析版本目录 → 依次尝试可用点云文件（lod-meta.json → meta.json → scene.compressed.ply）
async function loadSupersplatScene(raw, { fromUrl = false } = {}) {
  if (state.ssLoading) return false;
  const id = parseSceneId(raw);
  if (!id) {
    $('ss-dialog').hidden = false;
    setSsProgress(null);
    setSsError(supersplatErrorMessage({ code: 'invalid-link' }));
    $('ss-input').focus();
    return false;
  }
  const current = beginLoad(true);
  const initialMessage = `解析 SuperSplat 场景 ${id} …`;
  setSsProgress(initialMessage);
  if (fromUrl) $('status').textContent = initialMessage;
  else {
    $('ss-dialog').hidden = false;
    setSsError('');
  }
  try {
    const resolved = await resolveSupersplatScene(id);
    // Only HTTP(S) explicit link overrides are accepted; the source is otherwise its published settings.
    const linkSkyboxUrl = readSceneLinkSkybox(raw) ?? (fromUrl && params.has('sourceSkybox')
      ? readSceneLinkSkybox(`${id}?skybox=${encodeURIComponent(params.get('sourceSkybox'))}`) : null);
    if (!current()) return false;
    let lastErr = null;
    for (const cand of resolved.content) {
      const msg = `加载 SuperSplat ${id} · v${resolved.version} · ${cand.filename} …`;
      setSsProgress(msg);
      if (fromUrl) $('status').textContent = msg;
      const ok = await mountViewer(current, {
        supersplatId: id, ssCamera: resolved.camera, contentUrl: cand.url,
        contentFilename: cand.filename, collisionUrl: resolved.collisionUrl, fromUrl,
        sourceSkyboxUrl: linkSkyboxUrl ?? resolved.skyboxUrl,
      });
      if (!current()) return false;
      if (ok) {
        setSceneQuery(id, 'supersplat', linkSkyboxUrl);
        $('ss-dialog').hidden = true;
        setSsError('');
        setSsProgress(null);
        return true;
      }
      lastErr = new Error(`无法打开 ${cand.filename}`);
    }
    throw lastErr ?? new Error('场景没有可打开的点云文件');
  } catch (err) {
    if (!current()) return false;
    if (!err?.code) showError(err); // 已知场景错误只在弹窗提示，不刷底部错误条
    $('ss-dialog').hidden = false;
    setSsProgress(null);
    setSsError(supersplatErrorMessage(err));
    $('status').textContent = '加载失败';
  } finally {
    endLoad(current);
  }
  return false;
}

// —— 知天下作品 ID / 链接加载（公开 API → csign 解码 → SOG 直连）——
function ztxErrorMessage(err) {
  const messages = {
    'invalid-link': '不是有效的知天下作品 ID 或链接（示例：jlg97gxq 或 https://3d.explorerglobal.cn/model/jlg97gxq）',
    'not-found': '未找到该知天下作品（ID 不存在或未公开）',
    'unsupported': '该知天下作品没有可打开的 SOG 文件',
    'expired': '知天下下载凭证已过期，请重试',
    'network': '访问知天下 API / 下载 SOG 失败，请检查网络后重试',
    'broken': '知天下作品解析失败（csign 解码或数据异常）',
  };
  return messages[err?.code] ?? `加载失败：${err?.message ?? err}`;
}

let ztxDecoderReady = null;
async function ensureZtxDecoder() {
  if (!ztxDecoderReady) {
    ztxDecoderReady = initCsignDecoder(SINGLE?.csignWasm ?? new URL('../assets/zhitianxia/csign_decoder_bg.wasm', import.meta.url))
      .catch((e) => { ztxDecoderReady = null; throw e; });
  }
  return ztxDecoderReady;
}

async function loadZtxScene(raw, { fromUrl = false } = {}) {
  if (state.ssLoading) return false;
  const id = parseZtxId(raw);
  if (!id) {
    setSsMode('ztx');
    setSsProgress(null);
    setSsError(ztxErrorMessage(new ZtxError('invalid-link')));
    $('ss-input').focus();
    return false;
  }
  const current = beginLoad(true);
  const initialMessage = `解析知天下作品 ${id} …`;
  setSsProgress(initialMessage);
  if (fromUrl) $('status').textContent = initialMessage;
  else setSsError('');
  try {
    await ensureZtxDecoder();
    if (!current()) return false;
    const info = await resolveZtxSog(id, { decodeCsign });
    if (!current()) return false;
    const msg = `加载知天下 ${id} · ${info.name} · SOG …`;
    setSsProgress(msg);
    if (fromUrl) $('status').textContent = msg;
    const bytes = await fetchZtxSog(info);
    if (!current()) return false;
    const ok = await mountViewer(current, {
      ztxId: id, ztxContents: bytes, ztxRotation: info.rotation, ztxCamera: info.camera, fromUrl,
      contentUrl: `https://3d.explorerglobal.cn/model/${id}.sog`, contentFilename: info.filename,
    });
    if (!current()) return false;
    if (ok) {
      setSceneQuery(id, 'ztx');
      $('ss-dialog').hidden = true;
      setSsError('');
      setSsProgress(null);
      return true;
    }
    throw new Error('无法打开 SOG');
  } catch (err) {
    if (!current()) return false;
    if (!err?.code) showError(err);
    setSsMode('ztx');
    setSsProgress(null);
    setSsError(ztxErrorMessage(err));
    $('status').textContent = '加载失败';
  } finally {
    endLoad(current);
  }
  return false;
}

function stopTour() {
  if (state.tourTimer) { clearInterval(state.tourTimer); state.tourTimer = null; $('btn-tour').textContent = '巡航'; }
}

function saveScreenshot() {
  run(async () => {
    const img = await state.viewer.captureFrame({ width: 1280, height: 720, supersample: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(img.width, img.height);
    const raw = Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0));
    data.data.set(raw);
    ctx.putImageData(data, 0, 0);
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${state.sceneKey.replace(/\.[^.]+$/, '')}_${Date.now()}.png`;
    a.click();
  });
}

function bindObjectsUI() {
  const typeSel = $('obj-type');
  for (const t of TYPES) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.label;
    typeSel.appendChild(opt);
  }

  const palette = $('obj-palette');
  PALETTE.forEach((hex) => {
    const sw = document.createElement('button');
    sw.className = 'swatch' + (hex === state.placeColor ? ' active' : '');
    sw.style.background = hex;
    sw.title = hex;
    sw.onclick = () => {
      state.placeColor = hex;
      palette.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('active', s === sw));
      const sel = state.objects?.get(state.objects.selectedId);
      if (sel && sel.type !== 'axes') {
        pushHistory();
        state.objects.update(sel.id, { color: hex });
      }
    };
    palette.appendChild(sw);
  });

  $('btn-edit-mode').onclick = () => run(() => {
    if (!state.editMode && state.view?.fisheye > 0) {
      showError('鱼眼视野（FOV > 120°）下仅可查看 3D 物体，不能点选/拖动编辑；请切换到 120° 以内（如广角 / 标准）');
      return;
    }
    setEditMode(!state.editMode);
  });
  $('btn-toggle-objects').onclick = () => run(() => {
    state.objectsVisible = !state.objectsVisible;
    state.objects?.setVisible(state.objectsVisible);
    $('btn-toggle-objects').classList.toggle('active', state.objectsVisible);
    $('btn-toggle-objects').textContent = state.objectsVisible ? '显示物体' : '隐藏物体';
  });
  $('btn-toggle-objects').classList.toggle('active', state.objectsVisible);
  const flySlider = $('fly-speed-slider');
  flySlider.oninput = () => {
    state.flySpeed = Number(flySlider.value);
    $('fly-speed-value').textContent = `${state.flySpeed} m/s`;
    state.viewer?.setFlySpeed?.(state.flySpeed);
  };
  state.viewer?.setFlySpeed?.(state.flySpeed);
  $('btn-place-mode').onclick = () => run(() => setPlacing(!state.placing));
  $('btn-place-center').onclick = () => run(async () => {
    if (!objectsUsable()) return;
    const surface = await state.objects.centerPlacement();
    addObjectAt(surface);
  });
  $('btn-obj-clear').onclick = () => run(() => {
    if (!state.objects.list().length) return;
    pushHistory();
    state.objects.clear();
  });
  $('btn-obj-del').onclick = () => run(() => {
    const id = state.objects.selectedId;
    if (!id) return;
    pushHistory();
    state.objects.remove(id);
  });
  $('btn-obj-undo').onclick = () => run(() => { if (state.editMode) undoObjects(); });
  $('btn-obj-redo').onclick = () => run(() => { if (state.editMode) redoObjects(); });
  $('btn-obj-dup').onclick = () => run(() => duplicateSelected());
  $('chk-snap').onchange = () => { state.snap = $('chk-snap').checked; };
  $('btn-scale-uniform').onclick = () => {
    state.uniformScale = !state.uniformScale;
    $('btn-scale-uniform').classList.toggle('active', state.uniformScale);
    $('btn-scale-uniform').setAttribute('aria-pressed', String(state.uniformScale));
  };
  $('btn-scale-uniform').classList.toggle('active', state.uniformScale);
  $('btn-scale-uniform').setAttribute('aria-pressed', String(state.uniformScale));

  // 编辑器字段变更写回
  const numFields = ['px', 'py', 'pz', 'rx', 'ry', 'rz', 'sx', 'sy', 'sz'];
  const commitField = () => {
    const id = state.objects?.selectedId;
    if (!id) return;
    const num = (k) => Number($(`obj-${k}`).value);
    const patch = {
      name: $('obj-name').value.trim() || undefined,
      position: [num('px'), num('py'), num('pz')],
      rotation: [num('rx'), num('ry'), num('rz')],
      scale: [num('sx'), num('sy'), num('sz')].map((v) => Math.max(v, 0.001)),
      color: $('obj-edit-color').value,
      opacity: Number($('obj-opacity').value),
    };
    if (patch.position.every(Number.isFinite) && patch.rotation.every(Number.isFinite)) {
      pushHistory();
      state.objects.update(id, patch);
    }
  };
  // 改名：输入即时生效（persist=false，列表即时刷新），失焦/回车再持久化；聚焦时记录一次历史快照
  $('obj-name').onfocus = () => pushHistory();
  $('obj-name').oninput = () => {
    const id = state.objects?.selectedId;
    if (!id) return;
    const val = $('obj-name').value.trim() || '未命名';
    const cur = state.objects.get(id);
    if (!cur || cur.name === val) return;
    state.objects.update(id, { name: val }, { persist: false });
    renderObjects();
  };
  $('obj-name').onchange = () => state.objects?.commit();
  $('obj-edit-color').onchange = commitField;
  $('obj-opacity').onchange = commitField;
  for (const f of numFields) $(`obj-${f}`).onchange = commitField;

  // Gizmo 模式：位置 / 大小 / 旋转
  const syncGizmoButtons = () => {
    for (const b of document.querySelectorAll('button[data-gizmo]')) {
      b.classList.toggle('active', b.dataset.gizmo === state.gizmoMode);
    }
  };
  const setGizmoMode = (mode) => {
    state.gizmoMode = mode;
    syncGizmoButtons();
  };
  for (const b of document.querySelectorAll('button[data-gizmo]')) {
    b.onclick = () => setGizmoMode(b.dataset.gizmo);
  }
  syncGizmoButtons();

  function duplicateSelected() {
    const mgr = state.objects;
    const id = mgr?.selectedId;
    if (!id || !mgr.get(id)) return;
    pushHistory();
    mgr.duplicate(id);
  }

  // 导出 CSV：有勾选只导出勾选，否则全部
  $('btn-export-csv').onclick = () => run(() => {
    const mgr = state.objects;
    if (!mgr) return;
    const all = mgr.list();
    const checked = all.filter((r) => state.objChecked.has(r.id));
    const chosen = checked.length ? checked : all;
    if (!chosen.length) {
      showError('没有可导出的 3D 物体');
      return;
    }
    const label = (t) => TYPES.find((x) => x.id === t)?.label ?? t;
    const csv = objectsToCsv(chosen, label, state.sceneKey);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${state.sceneKey.replace(/\.[^.]+$/, '')}_objects.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  // 从 CSV 导入 3D 物体：替换当前物体（与 KylinGSFPV 导出格式互通）
  $('btn-import-csv').onclick = () => $('import-csv-input').click();
  $('import-csv-input').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const list = parseObjectsCsv(await file.text());
      if (!state.objects) throw new Error('场景尚未加载完成');
      pushHistory();
      state.objects.load(list);
      persistObjects();
      renderObjects();
      clearError();
    } catch (err) {
      showError(err);
    }
    e.target.value = '';
  };

  // 视口交互（捕获阶段拦截，避免触发引擎相机拖拽）：
  // - 放置模式：按下即截获，抬起时射线命中表面则放置物体
  // - 编辑模式：点中物体则选中并开始拖动；点空白清空选择并把事件交给引擎旋转视角
  const viewport = $('viewport');

  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !state.objects) return;
    if (!state.editMode && !state.placing && !objectsInteractable()) return;
    state.down = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, place: state.placing };
    if (state.placing) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (!objectsInteractable()) return;
    // Shift + 点击：切换该物体的勾选（多选，供批量导出），不改变当前编辑对象
    if (e.shiftKey) {
      const hitShift = state.objects.pickAt(e.clientX, e.clientY);
      if (hitShift) {
        e.stopPropagation();
        e.preventDefault();
        state.down = null;
        if (state.objChecked.has(hitShift)) state.objChecked.delete(hitShift);
        else state.objChecked.add(hitShift);
        renderObjects();
        return;
      }
    }
    // Gizmo 手柄优先：命中坐标轴箭头/方块/圆环 → 轴约束拖动（位置/大小/旋转），普通视角也可用
    const gAxis = state.gizmo?.hitTest(e.clientX, e.clientY);
    if (gAxis !== null && gAxis !== undefined && state.gizmo?.beginDrag(gAxis, e.pointerId, e.clientX, e.clientY)) {
      pushHistory();
      e.stopPropagation();
      e.preventDefault();
      state.down = null;
      return;
    }
    const hit = state.objects.pickAt(e.clientX, e.clientY);
    if (hit) {
      e.stopPropagation();
      e.preventDefault();
      state.down = null;
      state.objects.select(hit);
      if (startDrag(e, hit)) pushHistory();
    } else if (state.editMode) {
      state.objects.select(null);
    }
  }, { capture: true });

  window.addEventListener('pointermove', (e) => {
    if (state.gizmo?.isDragging) {
      e.stopPropagation();
      e.preventDefault();
      state.gizmo.moveDrag(e.clientX, e.clientY);
      return;
    }
    if (state.drag && e.pointerId === state.drag.pointerId) {
      e.stopPropagation();
      e.preventDefault();
      moveDrag(e);
      return;
    }
    if (objectsInteractable()) state.gizmo?.hover(e.clientX, e.clientY);
  }, { capture: true });

  window.addEventListener('pointerup', (e) => {
    if (state.gizmo?.isDragging) {
      e.stopPropagation();
      e.preventDefault();
      state.gizmo.endDrag();
      state.down = null;
      return;
    }
    endDrag(e);
    if (objectsInteractable()) state.gizmo?.hover(e.clientX, e.clientY);
    const d = state.down;
    if (!d || d.pointerId !== e.pointerId) return;
    state.down = null;
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (!d.place) {
      // 普通视角点击空白（未拖动相机）取消选中，隐藏手柄
      if (!state.editMode && moved <= 6) state.objects?.select(null);
      return;
    }
    if (!state.placing) return;
    if (moved > 6) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    run(async () => {
      const surface = await state.objects.placeAtSurface(nx, ny);
      if (!surface) {
        showError('未命中场景表面，请点击模型实体，或改用「视野中心放置」');
        return;
      }
      addObjectAt(surface);
    });
  }, { capture: true });

  window.addEventListener('pointercancel', (e) => {
    if (state.gizmo?.isDragging) {
      state.gizmo.endDrag();
      state.down = null;
      return;
    }
    endDrag(e);
    if (state.down?.pointerId === e.pointerId) state.down = null;
  }, { capture: true });

  window.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    const tag = active?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!active?.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    // 编辑模式快捷键：撤销/重做/复制（输入框内保留浏览器原生行为）
    if (mod && state.editMode && !typing) {
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redoObjects(); else undoObjects();
        return;
      }
      if (key === 'y') { e.preventDefault(); redoObjects(); return; }
      if (key === 'd') { e.preventDefault(); duplicateSelected(); return; }
    }
    if (e.key === 'Escape') {
      if (state.placing) { setPlacing(false); return; }
      if (state.editMode) { setEditMode(false); return; }
      // 普通视角再按 Esc：取消选中，隐藏手柄与线框
      if (state.objects?.selectedId) { e.preventDefault(); state.objects.select(null); }
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.editMode && state.objects) {
      if (typing) return;
      const id = state.objects.selectedId;
      if (id) {
        e.preventDefault();
        pushHistory();
        run(() => state.objects.remove(id));
      }
      return;
    }
    if (!state.editMode || !state.objects || typing || mod || e.altKey) return;
    // G/R/S：切换手柄模式（位置 / 旋转 / 大小）
    if (key === 'g' || key === 'r' || key === 's') {
      e.preventDefault();
      setGizmoMode(key === 'g' ? 'translate' : key === 'r' ? 'rotate' : 'scale');
      return;
    }
    // F：聚焦选中物体
    if (key === 'f') {
      e.preventDefault();
      run(() => focusSelected());
      return;
    }
    // X / Y / Z：切换整物体拖动的轴锁（再按一次解除）
    if (key === 'x' || key === 'y' || key === 'z') {
      e.preventDefault();
      state.axisLock = state.axisLock === key ? null : key;
      updateEditTip();
    }
  });
}

function bindUI() {
  $('version').textContent = `v${APP_VERSION}`;

  // 更新记录（Changelog）弹窗：点击版本号打开，Esc / 关闭按钮 / 点击遮罩关闭
  const changelogModal = $('changelog-modal');
  const versionBtn = $('version');
  const renderChangelog = () => {
    const body = $('changelog-body');
    body.innerHTML = '';
    for (const rel of CHANGELOG) {
      const item = document.createElement('article');
      item.className = `cl-item${rel.version === APP_VERSION ? ' current' : ''}`;
      const head = document.createElement('div');
      head.className = 'cl-head';
      const ver = document.createElement('span');
      ver.className = 'cl-ver';
      ver.textContent = `v${rel.version}`;
      const date = document.createElement('span');
      date.className = 'cl-date';
      date.textContent = rel.date;
      head.append(ver, date);
      if (rel.version === APP_VERSION) {
        const badge = document.createElement('span');
        badge.className = 'cl-badge';
        badge.textContent = '当前版本';
        head.append(badge);
      }
      const list = document.createElement('ul');
      for (const line of rel.changes) {
        const li = document.createElement('li');
        li.textContent = line;
        list.append(li);
      }
      item.append(head, list);
      body.append(item);
    }
  };
  const setChangelogOpen = (open) => {
    if (open) renderChangelog();
    changelogModal.hidden = !open;
    versionBtn.classList.toggle('active', open);
    versionBtn.setAttribute('aria-expanded', String(open));
    if (open) $('btn-changelog-close').focus();
  };
  versionBtn.onclick = (e) => {
    e.stopPropagation();
    setChangelogOpen(changelogModal.hidden);
  };
  $('btn-changelog-close').onclick = () => setChangelogOpen(false);
  changelogModal.addEventListener('pointerdown', (e) => {
    if (e.target === changelogModal) setChangelogOpen(false);
  });
  // 捕获阶段拦截 Esc：弹窗打开时只关弹窗，不触发编辑模式退出等底层快捷键
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !changelogModal.hidden) {
      e.preventDefault();
      e.stopPropagation();
      setChangelogOpen(false);
    }
  }, true);

  // 在线场景 ID / 链接弹窗：SuperSplat（CDN）与知天下（csign → SOG）共用，按入口切换文案
  const ssModal = $('ss-dialog');
  const setSsOpen = (open) => {
    ssModal.hidden = !open;
    if (open) {
      if (!state.ssLoading) { setSsError(''); setSsProgress(null); }
      $('ss-input').focus();
      $('ss-input').select();
    }
  };
  const submitSs = () => {
    const raw = $('ss-input').value.trim();
    return ssMode === 'ztx' ? loadZtxScene(raw) : loadSupersplatScene(raw);
  };
  $('btn-supersplat').onclick = (e) => {
    e.stopPropagation();
    const wasZtx = ssMode === 'ztx';
    setSsMode('supersplat');
    setSsOpen(ssModal.hidden || wasZtx);
  };
  $('btn-ztx').onclick = (e) => {
    e.stopPropagation();
    setSsMode('ztx');
    setSsOpen(true);
  };
  $('btn-ss-close').onclick = () => setSsOpen(false);
  $('btn-ss-cancel').onclick = () => setSsOpen(false);
  ssModal.addEventListener('pointerdown', (e) => {
    if (e.target === ssModal) setSsOpen(false);
  });
  $('btn-ss-load').onclick = submitSs;
  $('ss-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitSs();
    }
  });
  // 捕获阶段拦截 Esc：SuperSplat 弹窗打开时只关弹窗，不穿透到编辑模式
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !ssModal.hidden) {
      e.preventDefault();
      e.stopPropagation();
      setSsOpen(false);
    }
  }, true);

  // 顶栏「更多」菜单：收纳显示物体 / 截图 / 全屏，保持顶栏精简
  const moreBtn = $('btn-more');
  const moreMenu = $('more-menu');
  const setMenuOpen = (open) => {
    moreMenu.hidden = !open;
    moreBtn.setAttribute('aria-expanded', String(open));
    moreBtn.classList.toggle('active', open);
  };
  moreBtn.onclick = (e) => {
    e.stopPropagation();
    setMenuOpen(moreMenu.hidden);
  };
  moreMenu.onclick = (e) => {
    if (e.target.closest('button')) setMenuOpen(false);
  };
  document.addEventListener('pointerdown', (e) => {
    if (!moreMenu.hidden && !e.target.closest('.menu-wrap')) setMenuOpen(false);
  });

  // 右侧抽屉：顶栏「面板」按钮开合，偏好存 localStorage
  const SIDEBAR_PREF = 'splatscout.sidebar.v1';
  const applySidebar = (open) => {
    $('sidebar').classList.toggle('closed', !open);
    $('btn-toggle-sidebar').classList.toggle('active', open);
    $('btn-toggle-sidebar').setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  let sidebarOpen = true;
  try { sidebarOpen = localStorage.getItem(SIDEBAR_PREF) !== '0'; } catch { /* 无存储权限时默认打开 */ }
  applySidebar(sidebarOpen);
  // 面板开合
  $('btn-toggle-sidebar').onclick = () => {
    sidebarOpen = !sidebarOpen;
    applySidebar(sidebarOpen);
    try { localStorage.setItem(SIDEBAR_PREF, sidebarOpen ? '1' : '0'); } catch { /* 忽略 */ }
  };

  // 视角模式
  for (const btn of document.querySelectorAll('button.mode')) {
    btn.onclick = () => run(() => {
      stopTour();
      if (state.editMode) setEditMode(false);
      state.viewer.state.cameraMode = btn.dataset.mode;
    });
  }
  // 在画布收到滚轮前拦截，避免引擎同时移动机位。小幅触控板输入累积到整度。
  const wheelFractions = new WeakMap();
  $('viewport').addEventListener('wheel', (e) => {
    const view = state.view;
    if (!view || !isReady() || e.defaultPrevented || e.ctrlKey || e.metaKey || !e.deltaY) return;
    if (e.target !== $('viewport') && !(e.target instanceof HTMLCanvasElement)) return;
    e.preventDefault();
    e.stopPropagation();
    const wheelRemainder = wheelFractions.get(view) || 0;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const delta = wheelRemainder + Math.max(-20, Math.min(20, e.deltaY * unit * 0.02));
    const step = Math.trunc(delta);
    wheelFractions.set(view, delta - step);
    if (step) view.setFov(Math.round(view.fov) + step);
  }, { capture: true, passive: false });

  // FOV 预设与滑块
  const slider = $('fov-slider');
  slider.min = String(FOV_LIMITS.min);
  slider.max = String(FOV_LIMITS.max);
  slider.oninput = () => run(() => state.view?.setFov(Number(slider.value)));
  for (const btn of document.querySelectorAll('button.preset')) {
    if (!VIEW_PRESETS.some((p) => p.id === btn.dataset.preset)) continue;
    btn.onclick = () => run(() => {
      prepareOrbit();
      state.view?.applyPreset(btn.dataset.preset);
    });
  }
  const prepareOrbit = () => {
    if (state.editMode) setEditMode(false);
    if (state.viewer.state.cameraMode !== 'orbit') state.viewer.state.cameraMode = 'orbit';
  };
  $('btn-frame').onclick = () => run(() => { prepareOrbit(); state.view?.frame(false); });
  $('btn-reset').onclick = () => run(() => { prepareOrbit(); state.view?.reset(); });
  $('btn-screenshot').onclick = saveScreenshot;
  $('btn-fullscreen').onclick = () => run(() => {
    const v = state.viewer;
    return v.state.isFullscreen ? v.exitFullscreen() : v.requestFullscreen();
  });

  // 打开本地场景
  $('btn-open-file').onclick = () => $('file-input').click();
  $('file-input').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const current = beginLoad(false);
    $('status').textContent = '正在识别本地场景…';
    try {
      const fileKey = await fileSceneKey(file, current);
      if (!current() || !fileKey) return;
      offerLegacyCopy(['splatscout.checkpoints.v1.', 'splatscout.objects.v1.'], file.name, fileKey,
        `找到旧版按文件名保存的「${file.name}」标注。其他同名文件也可能使用过它。确认属于当前场景并复制检查点和物体吗？原数据会保留。`);
      const ok = await mountViewer(current, { file, fileKey, contentFilename: file.name });
      if (current() && ok) setSceneQuery(null);
    } catch (error) {
      if (current()) showError(`本地场景打开失败：${error.message}`);
    } finally {
      endLoad(current);
    }
  };

  // 背景切换
  $('btn-skybox').onclick = () => {
    state.bgIndex = (state.bgIndex + 1) % BACKGROUNDS.length;
    // Avoid duplicate automatic/default choices on a local scene with no source skybox.
    if (state.bgIndex === 1 && !state.sourceSkyboxUrl && !state.explicitSkyboxUrl) state.bgIndex++;
    mountViewer();
  };

  // 保存检查点
  $('btn-add-cp').onclick = () => run(() => {
    const title = $('cp-title').value.trim();
    const cp = captureCheckpoint(title);
    state.checkpoints.push(cp);
    syncAnnotations();
    saveCheckpoints(state.sceneKey, state.checkpoints);
    $('cp-title').value = '';
    renderCheckpoints();
  });

  // 导出 / 导入（检查点 + 3D 物体）
  $('btn-export').onclick = () => {
    const blob = new Blob([exportScene(state.checkpoints, state.objects?.serialize() ?? [])], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${state.sceneKey.replace(/\.[^.]+$/, '')}_scene.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('btn-import').onclick = () => $('import-input').click();
  $('import-input').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { checkpoints, objects } = parseScene(await file.text());
      state.checkpoints = checkpoints;
      syncAnnotations();
      saveCheckpoints(state.sceneKey, state.checkpoints);
      renderCheckpoints();
      if (state.objects) {
        state.loadingObjects = true;
        try {
          state.objects.load(objects);
        } finally {
          state.loadingObjects = false;
        }
        persistObjects();
      }
      clearError();
    } catch (err) {
      showError(err);
    }
    e.target.value = '';
  };

  // 性能模式（鱼眼下不可用：随机累积渲染不支持鱼眼投影）
  $('chk-perf').onchange = () => run(() => {
    if (state.view?.fisheye > 0) {
      $('chk-perf').checked = false;
      showError('鱼眼视野下性能模式不适用（随机累积渲染不支持鱼眼投影），已保持关闭；FOV 回到 120° 以内自动恢复');
      return;
    }
    state.viewer.state.performanceMode = $('chk-perf').checked;
  });

  // 巡航检查点
  $('btn-tour').onclick = () => {
    if (state.tourTimer) { stopTour(); return; }
    if (!state.checkpoints.length) { showError('请先保存至少一个检查点'); return; }
    let i = 0;
    $('btn-tour').textContent = '停止巡航';
    const go = () => run(() => state.viewer.selectAnnotation(i++ % state.checkpoints.length));
    go();
    state.tourTimer = setInterval(go, 4000);
  };

  // 漫游方向键
  const stop = () => {
    if (!state.held) return;
    state.held = null;
    if (state.viewer) run(() => state.viewer.setMoveInput(0, 0));
  };
  for (const btn of $('move-pad').querySelectorAll('button')) {
    btn.onpointerdown = (e) => run(() => {
      stop();
      const held = { btn, pointerId: e.pointerId };
      state.held = held;
      btn.setPointerCapture(e.pointerId);
      state.viewer.setMoveInput(Number(btn.dataset.x), Number(btn.dataset.z));
      e.preventDefault();
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      btn.addEventListener(name, (e) => { if (e.pointerId === state.held?.pointerId) stop(); });
    }
  }
  window.addEventListener('blur', stop);
  document.addEventListener('visibilitychange', stop);
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return; // back-forward cache may resume this page
    requests.begin();
    state.introCleanup?.();
    state.viewer?.destroy();
    localUrl.release();
  });
}

bindUI();
bindObjectsUI();
// 单文件版启动无默认 demo 场景：提示用户从本地文件或在线 ID 打开
function showSingleLanding() {
  $('status').textContent = '就绪 · 点击「打开场景」选择本地文件，或用「SuperSplat ID」「知天下 ID」加载在线场景';
  $('progress-bar').style.width = '0%';
}

// ?scene=<ID> / ?ztx=<ID> 深链：启动时直接按 SuperSplat / 知天下加载；否则加载默认场景
if (state.pendingZtx) loadZtxScene(state.pendingZtx, { fromUrl: true });
else if (state.pendingScene) loadSupersplatScene(state.pendingScene, { fromUrl: true });
else if (state.contentUrl) mountViewer();
else showSingleLanding();
