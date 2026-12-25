// 检查点与 3D 物体持久化：按场景分组存 localStorage，支持 JSON 导入导出。
// 只负责读写与校验，不碰 viewer 或 DOM。
const CP_PREFIX = 'splatscout.checkpoints.v1.';
const OBJ_PREFIX = 'splatscout.objects.v1.';

function keyFor(prefix, sceneKey) {
  return prefix + (sceneKey || 'default');
}

function vec3(arr) {
  return Array.isArray(arr) && arr.length === 3 && arr.every(Number.isFinite);
}

// —— 检查点 ——
export function loadCheckpoints(sceneKey) {
  try {
    const raw = localStorage.getItem(keyFor(CP_PREFIX, sceneKey));
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data.filter(isValidCheckpoint) : [];
  } catch {
    return [];
  }
}

export function saveCheckpoints(sceneKey, list) {
  const clean = list.filter(isValidCheckpoint);
  localStorage.setItem(keyFor(CP_PREFIX, sceneKey), JSON.stringify(clean));
  return clean;
}

export function isValidCheckpoint(c) {
  return (
    c &&
    vec3(c.position) &&
    vec3(c.camera?.initial?.position) &&
    vec3(c.camera?.initial?.target) &&
    Number.isFinite(c.camera.initial.fov)
  );
}

// —— 3D 物体 ——
export function loadObjects(sceneKey) {
  try {
    const raw = localStorage.getItem(keyFor(OBJ_PREFIX, sceneKey));
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data.filter(isValidObject) : [];
  } catch {
    return [];
  }
}

export function saveObjects(sceneKey, list) {
  const clean = list.filter(isValidObject);
  localStorage.setItem(keyFor(OBJ_PREFIX, sceneKey), JSON.stringify(clean));
  return clean;
}

export function isValidObject(o) {
  return (
    o &&
    typeof o.type === 'string' &&
    vec3(o.position) &&
    vec3(o.scale) &&
    (o.rotation === undefined || vec3(o.rotation)) &&
    Number.isFinite(o.opacity ?? 1)
  );
}

// —— 3D 物体清单导出为 CSV ——
const round4 = (v) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : v);

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// sceneName: 场景标识；typeLabel: 类型 id → 显示名（默认原样输出 id）
export function objectsToCsv(list, typeLabel = (t) => t, sceneName = '') {
  const header = ['场景', 'ID', '名称', '类型', '位置X', '位置Y', '位置Z', '旋转X', '旋转Y', '旋转Z', '缩放X', '缩放Y', '缩放Z', '颜色', '不透明度'];
  const rows = list.map((o) => {
    const pos = o.position ?? [0, 0, 0];
    const rot = o.rotation ?? [0, 0, 0];
    const scl = o.scale ?? [1, 1, 1];
    return [
      sceneName,
      o.id ?? '',
      o.name ?? '',
      typeLabel(o.type),
      round4(pos[0]), round4(pos[1]), round4(pos[2]),
      round4(rot[0]), round4(rot[1]), round4(rot[2]),
      round4(scl[0]), round4(scl[1]), round4(scl[2]),
      o.color ?? '',
      round4(o.opacity ?? 1),
    ];
  });
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

// —— 从 CSV 导入 3D 物体（与 KylinGSFPV 的 objectsToCsv 格式一致）——
// 类型 id ↔ 中文标签（导出固定写中文，导入两者都接受；缺省名称用中文标签，与 KylinGSFPV 对齐）
const CSV_TYPE_LABELS = {
  box: '立方体', sphere: '球体', cylinder: '圆柱', cone: '圆锥',
  capsule: '胶囊', plane: '平面', axes: '三轴标尺',
};
const CSV_TYPE_IDS = {
  ...Object.fromEntries(Object.entries(CSV_TYPE_LABELS).map(([id, label]) => [label, id])),
  ...Object.fromEntries(Object.keys(CSV_TYPE_LABELS).map((id) => [id, id])),
};
const CSV_HEADER_ALIASES = {
  id: ['id'], name: ['名称', 'name'], type: ['类型', 'type'],
  px: ['位置x', 'posx', 'x'], py: ['位置y', 'posy', 'y'], pz: ['位置z', 'posz', 'z'],
  rx: ['旋转x', 'rotx'], ry: ['旋转y', 'roty'], rz: ['旋转z', 'rotz'],
  sx: ['缩放x', 'scalex'], sy: ['缩放y', 'scaley'], sz: ['缩放z', 'scalez'],
  color: ['颜色', 'color'], opacity: ['不透明度', 'opacity'],
};
const CSV_PALETTE = ['#ff5252', '#ffb74d', '#ffe066', '#69f0ae', '#4fc3f7', '#b388ff', '#ffffff'];

// RFC 4180 解析：引号内可含逗号、引号与换行
function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
      continue;
    }
    if (c === '"') { quoted = true; continue; }
    if (c === ',') { row.push(cell); cell = ''; continue; }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      continue;
    }
    cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

function headerIndexOf(header, key) {
  const names = CSV_HEADER_ALIASES[key];
  for (let i = 0; i < header.length; i++) {
    const h = header[i].replace(/^\uFEFF/, '').trim().toLowerCase();
    if (names.includes(h)) return i;
  }
  return -1;
}

// 解析同格式 CSV（场景列忽略、ID 保留、旋转缺省 0、不透明度缺省 1），坐标与缩放按原值使用
export function parseObjectsCsv(text) {
  const rows = parseCsvRows(String(text ?? '').replace(/^\uFEFF/, ''));
  if (rows.length === 0) throw new Error('CSV 为空');
  const header = rows[0];
  const col = Object.fromEntries(Object.keys(CSV_HEADER_ALIASES).map((k) => [k, headerIndexOf(header, k)]));
  for (const k of ['type', 'px', 'py', 'pz', 'sx', 'sy', 'sz']) {
    if (col[k] < 0) throw new Error(`CSV 缺少 ${CSV_HEADER_ALIASES[k][0]} 列`);
  }
  const num = (row, idx, label, line, fallback) => {
    if (idx < 0) return fallback ?? 0;
    const raw = (row[idx] ?? '').trim();
    if (raw === '' && fallback !== undefined) return fallback;
    const v = Number(raw);
    if (!Number.isFinite(v)) throw new Error(`CSV 第 ${line} 行的${label}不是有效数字：${raw}`);
    return v;
  };
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const line = i + 1;
    const rawType = (row[col.type] ?? '').trim();
    const type = CSV_TYPE_IDS[rawType] || CSV_TYPE_IDS[rawType.toLowerCase()];
    if (!type) throw new Error(`CSV 第 ${line} 行的类型无法识别：${rawType}`);
    const name = col.name >= 0 ? (row[col.name] ?? '').trim() : '';
    const color = (col.color >= 0 ? (row[col.color] ?? '').trim() : '') || CSV_PALETTE[0];
    const opacity = num(row, col.opacity, '不透明度', line, 1);
    out.push({
      id: (col.id >= 0 ? (row[col.id] ?? '').trim() : '') || `csv_${i}`,
      type,
      name: name || CSV_TYPE_LABELS[type] || rawType,
      position: [num(row, col.px, '位置X', line), num(row, col.py, '位置Y', line), num(row, col.pz, '位置Z', line)],
      rotation: [num(row, col.rx, '旋转X', line, 0), num(row, col.ry, '旋转Y', line, 0), num(row, col.rz, '旋转Z', line, 0)],
      scale: [num(row, col.sx, '缩放X', line), num(row, col.sy, '缩放Y', line), num(row, col.sz, '缩放Z', line)],
      color,
      opacity: Math.min(1, Math.max(0, opacity)),
    });
  }
  if (out.length === 0) throw new Error('CSV 中没有可导入的 3D 物体');
  return out;
}

// —— 统一导入导出（兼容旧版纯检查点文件）——
export function exportScene(checkpoints, objects) {
  return JSON.stringify({
    format: 'splatscout-scene',
    version: 2,
    checkpoints,
    objects,
  }, null, 2);
}

export function parseScene(text) {
  const data = JSON.parse(text);
  const cps = Array.isArray(data) ? data : data?.checkpoints;
  if (!Array.isArray(cps)) throw new Error('文件格式不正确：缺少 checkpoints');
  const cleanCps = cps.filter(isValidCheckpoint);
  if (cleanCps.length !== cps.length) throw new Error('文件包含无效检查点条目');
  const objects = Array.isArray(data?.objects) ? data.objects.filter(isValidObject) : [];
  if (objects.length !== (data?.objects?.length ?? 0)) throw new Error('文件包含无效物体条目');
  return { checkpoints: cleanCps, objects };
}
