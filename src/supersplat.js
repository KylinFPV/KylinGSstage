// SuperSplat 场景 ID / 链接解析与 CDN 资源定位（口径对齐 KylinGSFPV packages/scenes）。
// 场景文件直接从 SuperSplat 公共 CDN 拉取（<id>/v<N>/），不经任何自有服务端。
// 纯逻辑：不碰 DOM，fetch 由调用方注入，便于单测。

export const CDN = 'https://d28zzqy0iyovbz.cloudfront.net';

/** 场景 ID：6..32 位十六进制（官方目前在用 8 位）。 */
export const SCENE_ID_RE = /^[0-9a-f]{6,32}$/i;

/** SuperSplat 每次重新发布都会把版本目录 v<N> 递增，当前版 = 存在的最大 N。 */
export const VERSION_WINDOWS = [
  [1, 5],
  [6, 12],
  [13, 32],
  [33, 64],
];
// 找到的最高版之上连续 CLEAR 个版本都明确不存在（403/404）才停止搜索，容忍请求偶发失败
const CLEAR = 4;

// 场景目录里引擎可打开的点云文件（优先级从高到低）：流式 LOD SOG → 单文件 SOG → 老版压缩 PLY
export const CONTENT_FILES = [
  { file: 'lod-meta.json', kind: 'lod-meta' },
  { file: 'meta.json', kind: 'meta' },
  { file: 'scene.compressed.ply', kind: 'ply' },
];

const MAX_LINK_CHARS = 2048;
// 聊天软件、Markdown 等包在链接外面的符号
const WRAP_BEFORE = `<("'[`;
const WRAP_AFTER = `>)"'].,;:!?`;
// 裸 ID 后直接跟查询参数（SuperSplat 约定「在 URL 后加 ?budget=8&stochastic」被原样粘贴）
const BARE_ID_PARAMS = /^([0-9a-f]{6,32})[?&]([^#]*)(?:#.*)?$/i;

export class SupersplatError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = 'SupersplatError';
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
 * 解析 SuperSplat 场景 ID 或链接为小写 ID，无法识别返回 null。
 * 接受：裸 ID（可带 ?budget=8&stochastic 参数）、
 * https://superspl.at/scene/<id>、https://superspl.at/s?id=<id>、https://superspl.at/view?id=<id>（可省协议/带 www）。
 */
export function parseSceneId(raw) {
  const s = unwrap(raw);
  if (!s || s.length > MAX_LINK_CHARS) return null;
  if (SCENE_ID_RE.test(s)) return s.toLowerCase();
  if (BARE_ID_PARAMS.test(s)) return BARE_ID_PARAMS.exec(s)[1].toLowerCase();
  let u;
  try {
    u = new URL(s.includes('://') ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();
  if (host !== 'superspl.at' && host !== 'www.superspl.at') return null;
  const m = u.pathname.match(/^\/scene\/([0-9a-f]+)\/?$/i);
  if (m && SCENE_ID_RE.test(m[1])) return m[1].toLowerCase();
  if (u.pathname === '/s' || u.pathname === '/s/' || u.pathname === '/view' || u.pathname === '/view/') {
    const q = u.searchParams.get('id');
    if (q && SCENE_ID_RE.test(q)) return q.toLowerCase();
  }
  return null;
}

// 文件是否存在：2xx=yes；403/404=no（S3 对缺失文件回 403）；其余/请求异常=unknown（保守重试）
function seenOf(status) {
  if (status >= 200 && status < 300) return 'yes';
  return status === 403 || status === 404 ? 'no' : 'unknown';
}

async function probe(url, f) {
  let last = 'unknown';
  for (let i = 0; i < 2; i++) {
    try {
      // HEAD 是 CORS 安全方法，且避免按字节读 gzip/br 流式文件时被浏览器整请求判失败
      const r = await f(url, { method: 'HEAD' });
      last = seenOf(r.status);
      if (last !== 'unknown') return last;
    } catch {
      // 网络错误再试一次
    }
  }
  return last;
}

// 逐窗口并发探测 settings.json，取存在的最高版本
async function findVersion(id, f) {
  let best = null;
  let unsure = false;
  for (const [lo, hi] of VERSION_WINDOWS) {
    const vs = [];
    for (let v = lo; v <= hi; v++) vs.push(v);
    const results = await Promise.all(vs.map(async (v) => ({ v, s: await probe(`${CDN}/${id}/v${v}/settings.json`, f) })));
    for (const r of results) {
      if (r.s === 'yes') best = r.v; // 升序遍历，最后一个命中即最高版
      else if (r.s === 'unknown') unsure = true;
    }
    if (best !== null && hi - best >= CLEAR) return best;
  }
  if (best !== null) return best;
  if (unsure) throw new SupersplatError('network', `scene ${id}: the CDN did not answer for every version`);
  throw new SupersplatError('not-found', `scene ${id} not found`);
}

/**
 * 定位一个 SuperSplat 场景的可加载内容。
 * 返回 { id, version, dir, contentUrl, contentFilename, contentKind, content[], collisionUrl }；
 * content[] 按优先级排列（首选 lod-meta.json，损坏时可在应用层回退到后续项）。
 */
export async function resolveSupersplatScene(id, { fetchFn = fetch } = {}) {
  const sid = String(id ?? '').toLowerCase();
  if (!SCENE_ID_RE.test(sid)) throw new SupersplatError('invalid-link', `not a scene id: ${id}`);
  const v = await findVersion(sid, fetchFn);
  const dir = `${CDN}/${sid}/v${v}`;
  const probed = await Promise.all(CONTENT_FILES.map(async (c) => ({ ...c, seen: await probe(`${dir}/${c.file}`, fetchFn) })));
  const anyYes = probed.some((c) => c.seen === 'yes');
  if (!anyYes) {
    if (probed.some((c) => c.seen === 'unknown')) {
      throw new SupersplatError('network', `scene ${sid} v${v}: the CDN did not say which format it is`);
    }
    // 只有 GSAF 动画场景（scene.gsaf）时给出明确的不支持原因
    if ((await probe(`${dir}/scene.gsaf`, fetchFn)) === 'yes') {
      throw new SupersplatError('unsupported', `scene ${sid}: GSAF animated scenes are not supported`);
    }
    throw new SupersplatError('broken', `scene ${sid} v${v}: no openable splat file in the folder`);
  }
  const content = probed
    .filter((c) => c.seen !== 'no')
    .map((c) => ({ url: `${dir}/${c.file}`, filename: c.file, kind: c.kind, verified: c.seen === 'yes' }));
  const collisionUrl = (await probe(`${dir}/scene.voxel.json`, fetchFn)) === 'yes' ? `${dir}/scene.voxel.json` : null;
  // 场景自带的默认初始相机（SuperSplat viewer 打开时的机位）：settings.json v2 cameras[0].initial，v1 camera
  let camera = null;
  let skyboxUrl = null;
  try {
    const settingsUrl = `${dir}/settings.json`;
    const sr = await fetchFn(settingsUrl);
    if (sr.ok) {
      const settings = await sr.json();
      camera = readSceneCamera(settings);
      skyboxUrl = readSceneSkybox(settings, settingsUrl);
    }
  } catch { /* 读不到 settings.json 时退回自动取景 */ }
  const first = content[0];
  return {
    id: sid,
    version: v,
    dir,
    contentUrl: first.url,
    contentFilename: first.filename,
    contentKind: first.kind,
    content,
    collisionUrl,
    camera,
    skyboxUrl,
  };
}

/** 从 SuperSplat 场景的 settings.json 读取默认初始相机（口径同 KylinGSFPV readSceneCamera）：
 *  v2 取 cameras[0].initial，v1 取 camera；fov 缺省 90°。无法解析返回 null。 */
export function readSceneCamera(settings) {
  if (!settings || typeof settings !== 'object') return null;
  const num3 = (v) => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((x) => typeof x === 'number' && Number.isFinite(x))
    ? [v[0], v[1], v[2]] : null);
  const c = (Array.isArray(settings.cameras) ? settings.cameras[0]?.initial : null) ?? settings.camera;
  if (!c || typeof c !== 'object') return null;
  const position = num3(c.position);
  const target = num3(c.target);
  if (!position || !target) return null;
  const fov = typeof c.fov === 'number' && Number.isFinite(c.fov) && c.fov > 0 ? c.fov : 90;
  return { position, target, fov };
}

// Published SuperSplat v2 settings use background.skyboxUrl. The proposed
// background.skybox form (upstream PR #143) also supports a finite dome;
// only its default/box projection is compatible with this legacy renderer.
function httpSkyboxUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    return (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function readSceneSkybox(settings, settingsUrl) {
  const bg = settings?.background;
  if (!bg || typeof bg !== 'object') return null;
  const modern = bg.skybox;
  if (modern && typeof modern === 'object') {
    if (modern.projection !== undefined && modern.projection !== 'box') return null;
    return httpSkyboxUrl(modern.url, settingsUrl);
  }
  return httpSkyboxUrl(bg.skyboxUrl, settingsUrl);
}

// Explicit skybox query on a pasted SuperSplat link, not inferred from the ID.
export function readSceneLinkSkybox(raw) {
  if (!parseSceneId(raw)) return null;
  const str = unwrap(raw);
  try {
    const bare = BARE_ID_PARAMS.exec(str);
    const query = bare ? new URLSearchParams(bare[2]) :
      new URL(str.includes('://') ? str : `https://${str}`).searchParams;
    if (query.has('skydome') || (query.has('skyprojection') && query.get('skyprojection') !== 'box')) return null;
    return httpSkyboxUrl(query.get('skybox'));
  } catch { return null; }
}
