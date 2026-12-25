// 3D 物体管理层：直接向 PlayCanvas 场景加入不透明实体，与 3DGS 共享相机与深度缓冲。
// 依赖方向：objects.js -> engine/index.js（PlayCanvas 类）；不直接操作页面 DOM。
import {
  Entity, StandardMaterial, Vec3, Color, Picker, FisheyeProjection, BLEND_NONE, BLEND_PREMULTIPLIED,
} from '../engine/index.js';
import { measureBounds } from './bounds.js';


const ROOT_NAME = 'scout_objects_root';

// 各几何体默认尺寸基准（单位：场景尺度的比例）；axes 为三轴参照标尺
export const TYPES = [
  { id: 'box', label: '立方体', primitive: 'box' },
  { id: 'sphere', label: '球体', primitive: 'sphere' },
  { id: 'cylinder', label: '圆柱', primitive: 'cylinder' },
  { id: 'cone', label: '圆锥', primitive: 'cone' },
  { id: 'capsule', label: '胶囊', primitive: 'capsule' },
  { id: 'plane', label: '平面', primitive: 'plane' },
  { id: 'axes', label: '三轴标尺', primitive: null },
];

export const PALETTE = ['#ff5252', '#ffb74d', '#ffe066', '#69f0ae', '#4fc3f7', '#b388ff', '#ffffff'];

const AXIS_PARTS = [
  { name: 'X', color: '#ff5252', rotation: [0, 0, -90] },
  { name: 'Y', color: '#69f0ae', rotation: [0, 0, 0] },
  { name: 'Z', color: '#4fc3f7', rotation: [90, 0, 0] },
];

function hexToColor(hex) {
  return new Color().fromString(hex || PALETTE[0]);
}

function vec(arr) {
  return new Vec3(arr[0], arr[1], arr[2]);
}

// 场景尺度：用稳健包围盒最大边长（剔除离群点），决定默认物体尺寸与放置距离
function measureScene(app) {
  const bounds = measureBounds(app);
  return bounds ? bounds.span : 1;
}

// 射线与轴对齐包围盒（世界空间）求交，返回最近正向距离；不相交返回 null
function rayAabbHit(origin, dir, aabb) {
  const c = aabb.center;
  const h = aabb.halfExtents;
  const axes = [
    [origin.x, dir.x, c.x, h.x],
    [origin.y, dir.y, c.y, h.y],
    [origin.z, dir.z, c.z, h.z],
  ];
  let tmin = -Infinity;
  let tmax = Infinity;
  for (const [o, d, cc, hh] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < cc - hh || o > cc + hh) return null;
    } else {
      let t1 = (cc - hh - o) / d;
      let t2 = (cc + hh - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmax < 0 ? null : Math.max(tmin, 0);
}

// 选中高亮：自发光提亮到物体本色的 0.85 并放大自发光强度，配合三轴手柄标示选中
const SELECT_EMISSIVE = 0.85;
const SELECT_EMISSIVE_INTENSITY = 1.8;

function emissiveFor(c, selected) {
  return selected ? new Color(c.r * SELECT_EMISSIVE, c.g * SELECT_EMISSIVE, c.b * SELECT_EMISSIVE) : new Color(0, 0, 0);
}

function makeMaterial(hex, opacity, selected, fisheyeParams) {
  const mat = new StandardMaterial();
  const c = hexToColor(hex);
  mat.diffuse = c;
  mat.emissive = emissiveFor(c, selected);
  mat.emissiveIntensity = selected ? SELECT_EMISSIVE_INTENSITY : 1;
  mat.opacity = opacity;
  mat.metalness = 0;
  mat.gloss = 0.25;
  mat.blendType = opacity < 1 ? BLEND_PREMULTIPLIED : BLEND_NONE;
  mat.depthWrite = opacity >= 1;
  if (fisheyeParams) {
    mat.setDefine('SCENE_FISHEYE', true);
    for (const [k, v] of Object.entries(fisheyeParams)) mat.setParameter(k, v);
  }
  mat.update();
  return mat;
}

export function createObjectsManager({ app, onChange = () => {} }) {
  const root = app.root.findByName(ROOT_NAME) ?? new Entity(ROOT_NAME);
  if (!root.parent) app.root.addChild(root);
  // handle 未暴露内部 picker；自建一个与场景共享相机和 shader patch 的拾取器
  const picker = new Picker(app, app.root.findByName('camera'));

  let records = [];
  let selectedId = null;
  let seq = 0;
  let scale = measureScene(app);
  let visible = true;
  let fisheyeStrength = 0;
  let fisheyeParams = null;
  const fisheyeProj = new FisheyeProjection();

  function nextId() {
    seq += 1;
    return `obj_${Date.now().toString(36)}_${seq}`;
  }

  function defaultSize() {
    return scale * 0.04;
  }

  // span 可由调用方传入（避免重复采样）；不传则现场测量
  function refreshScale(span) {
    scale = Number.isFinite(span) && span > 0 ? span : measureScene(app);
  }

  // 场景内容/选中状态变化后统一请求引擎重绘（引擎有帧门控，不主动请求会停留在旧帧，看起来物体消失）
  function notify(options) {
    app.renderNextFrame = true;
    onChange(options);
  }

  // 显示/隐藏所有 3D 物体（由 UI 按钮控制，与鱼眼无关）
  function setVisible(value) {
    const next = !!value;
    if (visible === next) return;
    visible = next;
    root.enabled = visible;
    for (const rec of records) {
      if (rec.entity) rec.entity.enabled = visible;
    }
    app.renderNextFrame = true;
  }

  // 鱼眼强度 > 0 时，实体材质启用 SCENE_FISHEYE 分支，与 gsplat/sky 同屏正确投影
  function allMaterials() {
    const out = [];
    for (const rec of records) {
      for (const part of rec.parts ?? []) out.push(part.material);
    }
    return out;
  }

  function applyFisheyeDefine() {
    const on = fisheyeStrength > 0;
    for (const mat of allMaterials()) {
      mat.setDefine('SCENE_FISHEYE', on);
      if (on && fisheyeParams) {
        for (const [k, v] of Object.entries(fisheyeParams)) mat.setParameter(k, v);
      }
      mat.update();
    }
  }

  function setFisheye(strength) {
    const next = Number(strength) || 0;
    if (fisheyeStrength === next) return;
    fisheyeStrength = next;
    applyFisheyeDefine();
    app.renderNextFrame = true;
  }

  // 每帧渲染前同步鱼眼投影参数（与 Sky._onPreRender / gsplat 完全一致）
  function onPrerender() {
    if (fisheyeStrength <= 0 || !visible) return;
    const camera = app.root.findByName('camera')?.camera;
    if (!camera) return;
    fisheyeProj.update(fisheyeStrength, camera.fov, camera.projectionMatrix);
    if (!fisheyeProj.enabled) return;
    // 鱼眼参数与 gsplat frameUpdate 完全同源；视图矩阵与近远裁剪面由本模块每帧显式传入
    fisheyeParams = {
      fisheye_k: fisheyeProj.k,
      fisheye_inv_k: fisheyeProj.invK,
      fisheye_projMat00: fisheyeProj.projMat00,
      fisheye_projMat11: fisheyeProj.projMat11,
      scout_view: camera.viewMatrix.data,
      scout_planes: new Float32Array([camera.nearClip, camera.farClip, 0, 0]),
    };
    for (const mat of allMaterials()) {
      for (const [k, v] of Object.entries(fisheyeParams)) mat.setParameter(k, v);
    }
  }
  app.on('prerender', onPrerender);

  function buildEntity(rec) {
    const entity = new Entity(rec.name);
    const parts = [];

    const addPart = (name, primitive, hex, rotation, scaleVec, offsetVec) => {
      const mat = makeMaterial(hex, rec.opacity, rec.id === selectedId, fisheyeStrength > 0 ? fisheyeParams : null);
      const child = new Entity(name);
      child.addComponent('render', {
        type: primitive,
        material: mat,
        castShadows: false,
        receiveShadows: false,
      });
      child.setLocalEulerAngles(rotation[0], rotation[1], rotation[2]);
      if (scaleVec) child.setLocalScale(scaleVec);
      if (offsetVec) child.setLocalPosition(offsetVec);
      entity.addChild(child);
      parts.push({ entity: child, material: mat, hex });
    };

    const typeDef = TYPES.find((t) => t.id === rec.type) ?? TYPES[0];
    if (typeDef.primitive) {
      addPart(rec.name, typeDef.primitive, rec.color, [0, 0, 0]);
    } else {
      for (const part of AXIS_PARTS) {
        // 三轴杆：细长，沿各自轴正方向偏移半个杆长，使原点为交点
        addPart(part.name, 'cylinder', part.color, part.rotation,
          new Vec3(0.12, 1, 0.12), partOffset(part.rotation));
      }
    }

    entity.name = rec.name;
    entity.setLocalPosition(rec.position[0], rec.position[1], rec.position[2]);
    entity.setLocalEulerAngles(rec.rotation[0], rec.rotation[1], rec.rotation[2]);
    entity.setLocalScale(rec.scale[0], rec.scale[1], rec.scale[2]);
    root.addChild(entity);
    rec.entity = entity;
    rec.parts = parts;
  }

  // 三轴杆沿各自轴正方向伸出，局部 Y 轴先旋转到目标轴，再平移半个杆长
  function partOffset(rotation) {
    const rx = (rotation[0] * Math.PI) / 180;
    const rz = (rotation[2] * Math.PI) / 180;
    // 只涉及绕 X / Z 旋转：旋转 (0, 0.5, 0)
    let y = 0.5;
    let z = 0;
    let x = 0;
    // 绕 X
    const y1 = y * Math.cos(rx) - z * Math.sin(rx);
    const z1 = y * Math.sin(rx) + z * Math.cos(rx);
    y = y1; z = z1;
    // 绕 Z
    const x2 = x * Math.cos(rz) - y * Math.sin(rz);
    const y2 = x * Math.sin(rz) + y * Math.cos(rz);
    return new Vec3(x2, y2, z);
  }

  function applyTransform(rec) {
    if (!rec.entity) return;
    rec.entity.name = rec.name;
    rec.entity.setLocalPosition(vec(rec.position));
    rec.entity.setLocalEulerAngles(vec(rec.rotation));
    rec.entity.setLocalScale(vec(rec.scale));
  }

  function applyMaterial(rec) {
    if (!rec.parts) return;
    const selected = rec.id === selectedId;
    for (const part of rec.parts) {
      const hex = rec.type === 'axes' ? part.hex : rec.color;
      const mat = part.material;
      const c = hexToColor(hex);
      mat.diffuse = c;
      mat.emissive = emissiveFor(c, selected);
      mat.emissiveIntensity = selected ? SELECT_EMISSIVE_INTENSITY : 1;
      mat.opacity = rec.opacity;
      mat.blendType = rec.opacity < 1 ? BLEND_PREMULTIPLIED : BLEND_NONE;
      mat.depthWrite = rec.opacity >= 1;
      mat.setDefine('SCENE_FISHEYE', fisheyeStrength > 0);
      if (fisheyeStrength > 0 && fisheyeParams) {
        for (const [k, v] of Object.entries(fisheyeParams)) mat.setParameter(k, v);
      }
      mat.update();
    }
  }

  function get(id) {
    return records.find((r) => r.id === id) ?? null;
  }

  function add(spec = {}) {
    const size = defaultSize();
    const type = TYPES.some((t) => t.id === spec.type) ? spec.type : TYPES[0].id;
    const count = records.filter((r) => r.type === type).length + 1;
    const label = TYPES.find((t) => t.id === type).label;
    const rec = {
      id: nextId(),
      type,
      name: spec.name || `${label} ${count}`,
      position: spec.position ? [...spec.position] : [0, 0, 0],
      rotation: spec.rotation ? [...spec.rotation] : [0, 0, 0],
      scale: spec.scale ? [...spec.scale] : [size, size, size],
      color: spec.color || PALETTE[seq % PALETTE.length],
      opacity: Number.isFinite(spec.opacity) ? spec.opacity : 1,
    };
    buildEntity(rec);
    if (rec.entity) rec.entity.enabled = visible;
    records.push(rec);
    select(rec.id); // select 内部触发 onChange
    return rec;
  }

  // options.persist=false 用于拖动过程中只刷新画面，松手后再提交
  function update(id, patch, options = {}) {
    const rec = get(id);
    if (!rec) return;
    const typeChanged = patch.type !== undefined && patch.type !== rec.type;
    for (const key of ['name', 'type', 'position', 'rotation', 'scale', 'color', 'opacity']) {
      if (patch[key] !== undefined) rec[key] = patch[key];
    }
    if (typeChanged) {
      destroyRec(rec);
      buildEntity(rec);
      app.renderNextFrame = true;
    } else {
      applyTransform(rec);
      // 拖动/数值位置改动不重建材质，避免每帧触发材质更新造成拖动卡顿
      if (patch.color !== undefined || patch.opacity !== undefined) applyMaterial(rec);
      app.renderNextFrame = true;
    }
    notify({ persist: options.persist !== false });
  }

  // 复制选中物体：沿 X 偏移约 0.6 倍最大边长，避免完全重叠
  function duplicate(id) {
    const src = get(id);
    if (!src) return null;
    const offset = Math.max(src.scale[0], src.scale[1], src.scale[2]) * 0.6 || defaultSize();
    return add({
      type: src.type,
      name: `${src.name} 副本`,
      position: [src.position[0] + offset, src.position[1], src.position[2]],
      rotation: [...src.rotation],
      scale: [...src.scale],
      color: src.color,
      opacity: src.opacity,
    });
  }

  // 结束一次连续编辑（拖动）：触发持久化
  function commit() {
    notify({ persist: true });
  }

  function destroyRec(rec) {
    if (rec.entity) {
      rec.entity.destroy();
      rec.entity = null;
      rec.parts = [];
    }
  }

  function remove(id) {
    const i = records.findIndex((r) => r.id === id);
    if (i < 0) return;
    destroyRec(records[i]);
    records.splice(i, 1);
    if (selectedId === id) selectedId = null;
    notify();
  }

  function clear() {
    for (const rec of records) destroyRec(rec);
    records = [];
    selectedId = null;
    notify();
  }

  function select(id) {
    const next = get(id) ? id : null;
    if (selectedId === next) return;
    selectedId = next;
    for (const rec of records) applyMaterial(rec);
    notify();
  }

  function serialize() {
    return records.map(({ id, type, name, position, rotation, scale, color, opacity }) => ({
      id, type, name, position, rotation, scale, color, opacity,
    }));
  }

  function load(list) {
    for (const rec of records) destroyRec(rec);
    records = [];
    selectedId = null;
    for (const spec of list) {
      if (!spec || !TYPES.some((t) => t.id === spec.type)) continue;
      const rec = {
        id: spec.id || nextId(),
        type: spec.type,
        name: spec.name || '',
        position: [...spec.position],
        rotation: [...(spec.rotation ?? [0, 0, 0])],
        scale: [...spec.scale],
        color: spec.color || PALETTE[0],
        opacity: Number.isFinite(spec.opacity) ? spec.opacity : 1,
      };
      buildEntity(rec);
      if (rec.entity) rec.entity.enabled = visible;
      records.push(rec);
    }
    notify();
  }

  // 拾取 3DGS 表面 3D 坐标；nx/ny 为相对视口的 0..1 归一化坐标
  async function placeAtSurface(nx, ny) {
    return picker.pickSurface(nx, ny);
  }

  // 在视野中心放置：优先命中表面，否则放在相机前方
  async function centerPlacement() {
    const surface = await placeAtSurface(0.5, 0.5);
    if (surface) return { position: surface.position, normal: surface.normal };
    const cam = app.root.findByName('camera');
    const dist = Math.max(scale * 1.2, 1);
    const fwd = cam.forward;
    const p = cam.getPosition();
    return {
      position: new Vec3(p.x + fwd.x * dist, p.y + fwd.y * dist, p.z + fwd.z * dist),
      normal: new Vec3(0, 1, 0),
    };
  }

  // 按表面法线给物体留出半高，避免陷入表面
  function restingOffset(rec, normal) {
    const half = rec.scale[1] * 0.5;
    return new Vec3(normal.x * half, normal.y * half, normal.z * half);
  }

  // 屏幕坐标 → 世界射线（近裁剪面点与方向）
  function screenRay(clientX, clientY) {
    const canvas = app.graphicsDevice.canvas;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const cam = app.root.findByName('camera');
    if (!cam?.camera) return null;
    const near = cam.camera.screenToWorld(px, py, cam.camera.nearClip);
    const far = cam.camera.screenToWorld(px, py, cam.camera.farClip);
    const dir = new Vec3().sub2(far, near).normalize();
    return { origin: cam.getPosition(), dir };
  }

  // 屏幕射线与过 planePoint、法线 planeNormal 的平面求交；拖动物体时用
  function intersectPlane(clientX, clientY, planePoint, planeNormal) {
    const ray = screenRay(clientX, clientY);
    if (!ray) return null;
    const n = planeNormal;
    const denom = ray.dir.x * n.x + ray.dir.y * n.y + ray.dir.z * n.z;
    if (Math.abs(denom) < 1e-6) return null;
    const ox = ray.origin.x, oy = ray.origin.y, oz = ray.origin.z;
    const t = ((planePoint.x - ox) * n.x + (planePoint.y - oy) * n.y + (planePoint.z - oz) * n.z) / denom;
    if (t <= 0) return null;
    return new Vec3(ox + ray.dir.x * t, oy + ray.dir.y * t, oz + ray.dir.z * t);
  }

  // 射线选中已摆放物体：返回最近命中的 id
  function pickAt(clientX, clientY) {
    if (!visible) return null;
    const ray = screenRay(clientX, clientY);
    if (!ray) return null;
    const origin = ray.origin;
    const dir = ray.dir;
    let best = null;
    let bestT = Infinity;
    for (const rec of records) {
      for (const part of rec.parts) {
        const aabb = part.entity.render?.meshInstances?.[0]?.aabb;
        if (!aabb) continue;
        const t = rayAabbHit(origin, dir, aabb);
        if (t !== null && t < bestT) {
          bestT = t;
          best = rec.id;
        }
      }
    }
    return best;
  }

  function destroy() {
    app.off('prerender', onPrerender);
    clear();
    picker.release();
    root.destroy();
  }

  return {
    get selectedId() { return selectedId; },
    get scale() { return scale; },
    get visible() { return visible; },
    refreshScale,
    setVisible, setFisheye,
    add, duplicate, update, commit, remove, clear, select, get, list: () => records,
    serialize, load, placeAtSurface, centerPlacement, restingOffset,
    screenRay, intersectPlane, pickAt, destroy,
  };
}
