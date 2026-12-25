// 知天下（3d.explorerglobal.cn）作品 ID → SOG 解析与下载（口径对齐 KylinGSFPV packages/scenes/src/zhitianxia.ts）。
// 链路：公开详情 API 取 csign 加密信封 → 本地 WASM 解码出 { u, c, exp } → 以 URL query `?csign=`（referrerPolicy no-referrer）下载 .sog。
// csign 为一次性鉴权，每次加载现取现解；纯逻辑，不碰 DOM，fetch 与解码器由调用方注入，便于单测。
// 同一份 API 答案里的 modelRotate 是模型自身朝向（见 ztxModelRotation），加载后要设到模型实体上。

export const API = 'https://model-api.explorerglobal.cn';

/** 知天下作品 ID：8 位小写字母数字（如 jlg97gxq）；作者 ID 同为 8 位但只出现在 /models/author/ 下。 */
export const ZTX_ID_RE = /^[a-z0-9]{8}$/i;

const MAX_LINK_CHARS = 2048;
// 聊天软件、Markdown 等包在链接外面的符号
const WRAP_BEFORE = `<("'[`;
const WRAP_AFTER = `>)"'].,;:!?`;

export class ZtxError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = 'ZtxError';
  }
}

function unwrap(raw) {
  const t = String(raw ?? '').trim();
  let a = 0;
  while (a < t.length && WRAP_BEFORE.includes(t[a])) a++;
  let b = t.length;
  while (b > a && WRAP_AFTER.includes(t[b - 1])) b--;
  return t.slice(a, b).trim();
}

/**
 * 解析知天下作品 ID 或链接为小写 8 位 ID，无法识别返回 null。
 * 接受：裸 ID（jlg97gxq）、https://3d.explorerglobal.cn/model/<id>、https://3d.explorerglobal.cn/model/<id>?...。
 * 不接受 /models/author/<id>（作者主页，非作品）。
 */
export function parseZtxId(raw) {
  const s = unwrap(raw);
  if (!s || s.length > MAX_LINK_CHARS) return null;
  if (ZTX_ID_RE.test(s)) return s.toLowerCase();
  let u;
  try {
    u = new URL(s.includes('://') ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  if (host !== '3d.explorerglobal.cn' && host !== 'www.3d.explorerglobal.cn' && host !== 'explorerglobal.cn') return null;
  const m = u.pathname.match(/^\/model\/([a-z0-9]{8})\/?$/i);
  return m ? m[1].toLowerCase() : null;
}

/** 从详情 API 的 ready_files 中挑出可直接下载的 SOG（status=done 且带 csign）。 */
export function pickSogFile(readyFiles) {
  if (!Array.isArray(readyFiles)) return null;
  return readyFiles.find((f) => f?.kind === 'sog' && f?.status === 'done' && typeof f?.csign === 'string' && f.csign.trim()) ?? null;
}

// —— 模型自身朝向（对齐知天下前端 modelFileMaintenance 的 B / jd）：知天下按 modelRotate 摆正模型，
// 我们的渲染器（SuperSplat 引擎）对 SOG/PLY 默认加 (0,0,180) 翻转，模型自身若是正的就会被翻倒（重力像反了）。
// 所以要把 modelRotate 原样作为模型实体的欧拉角（度，XYZ 顺序）用上。
const RAW_CAPTURE_KINDS = new Set(['mixed', 'insv', 'osv', 'mp4', 'mov']);
const CAPTURED_FILE_KINDS = new Set(['insv', 'osv', 'mp4', 'mov', 'video_preview']);

function eulerOf(raw) {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const v = raw.slice(0, 3).map((x) => Number(x));
  return v.every(Number.isFinite) ? [v[0], v[1], v[2]] : null;
}

function photoCountOf(sd, images) {
  const direct = Number(sd?.photo_count) || 0;
  if (direct > 0) return direct;
  const segs = sd?.settings?.image_segments;
  if (Array.isArray(segs) && segs.length > 0) {
    const sum = segs.reduce((s, x) => s + (Number(x?.photo_count) || 0), 0);
    if (sum > 0) return sum;
  }
  if (Array.isArray(images) && images.length > 0) {
    return images.filter((x) => !x?.kind || x.kind === 'raw').length;
  }
  return 0;
}

/** 现场采集（照片 / 视频 / insta360 pano）而非用户上传的成品点云。 */
function isCapture(d) {
  const sd = d?.shooting_detail;
  if (sd) {
    if (
      RAW_CAPTURE_KINDS.has(String(sd.raw_data ?? '').toLowerCase()) ||
      photoCountOf(sd, d.images) > 0 ||
      (Number(sd.video_count) || 0) > 0 ||
      (Number(sd.duration) || 0) > 0
    ) {
      return true;
    }
    const st = sd.settings;
    if (
      st &&
      (st.compute_mode ||
        (Array.isArray(st.image_segments) && st.image_segments.length > 0) ||
        (Array.isArray(st.video_segments) && st.video_segments.length > 0))
    ) {
      return true;
    }
  }
  const files = Array.isArray(d?.ready_files) ? d.ready_files : [];
  return (
    (Array.isArray(d?.images) && d.images.length > 0) ||
    files.some((f) => CAPTURED_FILE_KINDS.has(String(f?.kind ?? '').toLowerCase()))
  );
}

/** 知天下前端的 fromUserUploadFile：用户上传的成品点云（其原始数据默认是上下颠倒的）。 */
function isUserUpload(d) {
  if (d?.showing_detail?.info?.user_has_edited_point_cloud) return true;
  if (isCapture(d)) return false;
  const files = Array.isArray(d?.ready_files) ? d.ready_files : [];
  const sog = files.find((f) => f?.kind === 'sog' && f?.status === 'done');
  const sd = d?.shooting_detail;
  return !!(sog?.user_id || sd?.source_file || (sd?.upload_channel === 'pcadmin' && files.some((f) => f?.kind === 'cply')));
}

/**
 * 模型在知天下查看器里的朝向：showing_detail.info.modelRotate（有限三元组）优先；
 * 否则退回 SOG 的 voxel_params.world_rotate，再否则 [0, 0, 用户上传 ? 180 : 0]。
 * 例：jlg97gxq [1, 0, 0]、8lyp4mzl [0, 53.38, 0]、4l1qyr02 [0, 0, 180]。
 */
export function ztxModelRotation(model) {
  const d = model ?? {};
  const rot = eulerOf(d.showing_detail?.info?.modelRotate);
  if (rot) return rot;
  const files = Array.isArray(d.ready_files) ? d.ready_files : [];
  const wr = eulerOf(files.find((f) => f?.kind === 'sog')?.voxel_params?.world_rotate);
  if (wr) return wr;
  return [0, 0, isUserUpload(d) ? 180 : 0];
}

function vec3Of(raw) {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const v = raw.slice(0, 3).map((x) => Number(x));
  return v.every(Number.isFinite) ? [v[0], v[1], v[2]] : null;
}

// PlayCanvas 欧拉角（度，setFromEulerAngles 顺序）的前向方向（-Z）。
function forwardOf(e) {
  const h = Math.PI / 360;
  const ex = e[0] * h, ey = e[1] * h, ez = e[2] * h;
  const sx = Math.sin(ex), cx = Math.cos(ex);
  const sy = Math.sin(ey), cy = Math.cos(ey);
  const sz = Math.sin(ez), cz = Math.cos(ez);
  const qx = sx * cy * cz - cx * sy * sz;
  const qy = cx * sy * cz + sx * cy * sz;
  const qz = cx * cy * sz - sx * sy * cz;
  const qw = cx * cy * cz + sx * sy * sz;
  // v' = v + w*t + q×t, t = 2 q×v, v = (0, 0, -1)
  const tx = -2 * qy, ty = 2 * qx;
  return [qw * tx - qz * ty, qw * ty + qz * tx, -1 + qx * ty - qy * tx];
}

/**
 * 知天下打开作品时的默认相机（ShowingDetail / model2 Xo）：showing_detail.info.camera
 * （position，目标取 lookat，否则 eulerAngles，否则 rotateCenter / [0,0,0]），否则取 openingCameras 中默认控制模式的那项。
 * 坐标即模型按 modelRotate 摆正后的世界坐标（与我们渲染器一致），所以可用它作为首次取景，与知天下看到的一致。
 * rotateCenter / modelPosition 的偏移与其查看器同口径（r = [0,-2*rotateCenter.y,0] - modelPosition）。
 */
export function ztxDefaultCamera(model) {
  const d = model ?? {};
  const info = d.showing_detail?.info;
  if (!info) return null;
  const oc = info.openingCameras && typeof info.openingCameras === 'object' ? info.openingCameras : {};
  const mode = typeof info.defaultControlType === 'string' ? info.defaultControlType : '';
  const candidates = [info.camera];
  for (const k of [mode, 'fly', 'walk', 'thirdperson', 'orbit']) {
    if (k && oc[k] !== undefined) candidates.push(oc[k]);
  }
  const rc = vec3Of(info.rotateCenter) ?? [0, 0, 0];
  const mp = vec3Of(info.modelPosition) ?? [0, 0, 0];
  const off = [-mp[0], -2 * rc[1] - mp[1], -mp[2]];
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'object') continue;
    const position = vec3Of(raw.position);
    if (!position) continue;
    let target = vec3Of(raw.lookat);
    if (!target) {
      const e = eulerOf(raw.eulerAngles);
      if (e) {
        const f = forwardOf(e);
        target = [position[0] + f[0] * 10, position[1] + f[1] * 10, position[2] + f[2] * 10];
      } else {
        target = vec3Of(info.rotateCenter) ?? [0, 0, 0];
      }
    }
    if (off[0] !== 0 || off[1] !== 0 || off[2] !== 0) {
      position[0] += off[0]; position[1] += off[1]; position[2] += off[2];
      target[0] += off[0]; target[1] += off[1]; target[2] += off[2];
    }
    if (Math.hypot(target[0] - position[0], target[1] - position[1], target[2] - position[2]) < 1e-6) {
      target = [position[0], position[1], position[2] - 1];
    }
    const fov = Number(raw.fov);
    return { position, target, fov: Number.isFinite(fov) && fov > 0 ? fov : 60 };
  }
  return null;
}

/**
 * 解析作品 SOG 的加载信息。
 * 返回 { id, name, url, csign, exp, size, filename }；url 为临时签名直链，csign 为 X-CDN-Csign 头值。
 * decodeCsign(envelope) 由调用方注入（本地 WASM 解码器）。
 */
export async function resolveZtxSog(id, { fetchFn = fetch, decodeCsign } = {}) {
  const zid = String(id ?? '').toLowerCase();
  if (!ZTX_ID_RE.test(zid)) throw new ZtxError('invalid-link', `not a zitianxia id: ${id}`);
  if (typeof decodeCsign !== 'function') throw new ZtxError('broken', 'csign decoder is not available');

  let resp;
  try {
    resp = await fetchFn(`${API}/api/public/models/${zid}?view_kind=view`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
  } catch (e) {
    throw new ZtxError('network', `zitianxia API did not answer for ${zid}: ${String(e)}`);
  }
  if (resp.status === 404) throw new ZtxError('not-found', `zitianxia model ${zid} not found`);
  if (!resp.ok) throw new ZtxError('network', `zitianxia API answered ${resp.status}`);

  let doc;
  try {
    doc = await resp.json();
  } catch {
    throw new ZtxError('broken', 'zitianxia API answer is not JSON');
  }
  if (!doc?.succ || !doc?.data) throw new ZtxError('not-found', `zitianxia model ${zid} is not available`);
  const data = doc.data;
  const file = pickSogFile(data.ready_files);
  if (!file) {
    const kinds = (Array.isArray(data.ready_files) ? data.ready_files : []).map((f) => f?.kind).filter(Boolean).join(', ');
    throw new ZtxError('unsupported', `zitianxia model ${zid} has no openable SOG (files: ${kinds || 'none'})`);
  }

  let decoded;
  try {
    decoded = decodeCsign(file.csign);
  } catch (e) {
    throw new ZtxError('broken', `csign decode failed for ${zid}: ${String(e)}`);
  }
  if (!decoded?.u || !decoded?.c) throw new ZtxError('broken', 'csign payload is missing u or c');
  if (typeof decoded.exp === 'number' && decoded.exp <= Math.floor(Date.now() / 1000)) {
    throw new ZtxError('expired', `csign expired for ${zid}`);
  }
  return {
    id: zid,
    name: typeof data.name === 'string' ? data.name : zid,
    url: decoded.u,
    csign: decoded.c,
    exp: decoded.exp,
    size: file.size,
    filename: `${zid}.sog`,
    rotation: ztxModelRotation(data),
    camera: ztxDefaultCamera(data),
  };
}

/** 可分享的 SOG 直链：csign 放 URL query，OSS 接受简单 GET，无预检。 */
export function ztxSogUrl(resolved) {
  const u = new URL(resolved.url);
  u.searchParams.set('csign', resolved.csign);
  return u.toString();
}

/** 下载 SOG 字节，返回 ArrayBuffer。referrerPolicy:'no-referrer' 避开 OSS 的 Referer ACL。 */
export async function fetchZtxSog(resolved, { fetchFn = fetch, signal } = {}) {
  let resp;
  try {
    resp = await fetchFn(ztxSogUrl(resolved), {
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal,
    });
  } catch (e) {
    throw new ZtxError('network', `SOG download failed: ${String(e)}`);
  }
  if (!resp.ok) throw new ZtxError('network', `SOG download answered ${resp.status}`);
  return resp.arrayBuffer();
}
