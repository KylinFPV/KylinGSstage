#!/usr/bin/env node
// 构建 KylinGSstage 单文件离线版：dist/KylinGSstage-single.html
// 把 src + engine（4MB PlayCanvas+SuperSplat 引擎）打成单个 JS bundle，连同 CSS、wasm（csign/gsaf/zstd）
// 与默认天空盒全部内联进一个 HTML；双击即可用（file://），不再需要本地 HTTP 服务。
// 用法：node tools/build-single.mjs  （可用环境变量 ESBUILD 指定 esbuild 可执行文件）
// 依赖：一个 esbuild。默认从本仓 node_modules 或同级 KylinGSFPV 的 pnpm store 中查找。
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'dist');
const OUT_FILE = join(OUT_DIR, 'KylinGSstage-single.html');

function findEsbuild() {
  const candidates = [];
  if (process.env.ESBUILD) candidates.push(process.env.ESBUILD);
  candidates.push(join(ROOT, 'node_modules', '.bin', 'esbuild.exe'), join(ROOT, 'node_modules', '.bin', 'esbuild'));
  // 同级 KylinGSFPV自带的 pnpm store
  const pnpm = resolve(ROOT, '..', 'KylinGSFPV', 'node_modules', '.pnpm');
  if (existsSync(pnpm)) {
    for (const d of readdirSync(pnpm)) {
      if (!d.startsWith('@esbuild+win32-x64@')) continue;
      candidates.push(join(pnpm, d, 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe'));
    }
  }
  for (const c of candidates) if (c && existsSync(c) && statSync(c).isFile()) return c;
  throw new Error('未找到 esbuild：请设置环境变量 ESBUILD 指向 esbuild 可执行文件（例如 npm i -D esbuild 后指向 node_modules/.bin/esbuild）');
}

function bundleJs(esbuild) {
  // A Git checkout can turn the shared hard link into two regular files.
  const fpvModule = resolve(ROOT, '..', 'KylinGSFPV', 'apps', 'fly', 'src', 'scene-session.js');
  const readModule = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  if (existsSync(fpvModule) && readModule(fpvModule) !== readModule(join(ROOT, 'src', 'scene-session.js'))) {
    throw new Error('两个项目的 scene-session.js 已分叉，请先同步共享模块');
  }
  const tmp = join(tmpdir(), `kylin-single-${process.pid}.js`);
  const args = [
    join(ROOT, 'tools', 'single', 'entry.js'),
    '--bundle', '--format=esm', '--target=es2022',
    `--outfile=${tmp}`, '--log-level=warning', '--charset=utf8',
  ];
  const r = spawnSync(esbuild, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    throw new Error(`esbuild 失败（${r.status}）:\n${r.stderr || r.stdout}`);
  }
  return readFileSync(tmp, 'utf8');
}

const b64 = (p) => readFileSync(p).toString('base64');
const escapeScript = (s) => s.replace(/<\/script/gi, '<\\/script');

function main() {
  const esbuild = findEsbuild();
  console.log('esbuild:', esbuild);
  const js = bundleJs(esbuild);
  console.log('bundle:', (js.length / 1024 / 1024).toFixed(2), 'MB');

  const css = readFileSync(join(ROOT, 'engine', 'index.css'), 'utf8') + '\n' + readFileSync(join(ROOT, 'style.css'), 'utf8');
  const csign = b64(join(ROOT, 'assets', 'zhitianxia', 'csign_decoder_bg.wasm'));
  const gsaf = b64(join(ROOT, 'engine', 'gsaf-decoder.wasm'));
  const zstd = b64(join(ROOT, 'engine', 'zstd-decoder.wasm'));
  const skybox = b64(join(ROOT, 'data', 'skybox.webp'));

  const preamble = `(function () {
  function bytes(b64) { var bin = atob(b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function blobUrl(b64, type) { return URL.createObjectURL(new Blob([bytes(b64)], { type: type })); }
  window.__KYLIN_SINGLE__ = Object.assign(window.__KYLIN_SINGLE__ || {}, {
    single: true,
    csignWasm: bytes(${JSON.stringify(csign)}),
    gsafDecoderUrl: blobUrl(${JSON.stringify(gsaf)}, 'application/wasm'),
    zstdDecoderUrl: blobUrl(${JSON.stringify(zstd)}, 'application/wasm'),
    skyboxUrl: blobUrl(${JSON.stringify(skybox)}, 'image/webp')
  });
})();`;

  let html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const iconPath = './assets/favicon.svg';
  const iconDataUrl = 'data:image/svg+xml;base64,' + b64(join(ROOT, 'assets', 'favicon.svg'));
  if (!html.includes(iconPath)) throw new Error('Missing app icon reference in index.html');
  html = html.replaceAll(iconPath, iconDataUrl);
  const linkEngine = '<link rel="stylesheet" href="./engine/index.css" />';
  const linkStyle = '<link rel="stylesheet" href="./style.css" />';
  const scriptTag = '<script type="module" src="./src/app.js"></script>';
  if (!html.includes(linkEngine) || !html.includes(linkStyle) || !html.includes(scriptTag)) {
    throw new Error('index.html 结构已变化：找不到引擎/样式 link 或 app.js script 标签，请更新 tools/build-single.mjs');
  }
  html = html.replace(linkEngine, () => `<style>\n${css}\n</style>`);
  html = html.replace(linkStyle, () => '');
  const inject = `<script>\n${preamble}\n</script>\n<script type="module">\n${escapeScript(js)}\n</script>`;
  html = html.replace(scriptTag, () => inject);

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT_FILE, html, 'utf8');
  const mb = (statSync(OUT_FILE).size / 1024 / 1024).toFixed(2);
  console.log('已生成', OUT_FILE, `(${mb} MB)`);
}

try {
  main();
} catch (e) {
  console.error(String(e?.message ?? e));
  process.exit(1);
}
