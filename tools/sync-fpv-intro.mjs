// Run with Node 24. The browser uses the checked-in modules without an FPV installation.
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const check = process.argv.includes('--check');
for (const file of ['intro-noise', 'scene-intro', 'sky-intro']) {
  const source = new URL('../../KylinGSFPV/packages/render-pc/src/' + file + '.ts', import.meta.url);
  const dest = new URL('../src/fpv/' + file + '.js', import.meta.url);
  const js = stripTypeScriptTypes(readFileSync(source, 'utf8').replaceAll('\r\n','\n'), {mode: 'transform'})
    .replaceAll("from 'playcanvas'", "from '../../engine/index.js'")
    .replaceAll("from './intro-noise'", "from './intro-noise.js'")
    .replace(/[ \t]+$/gm, '').trim();
  const result = '// Generated from KylinGSFPV by tools/sync-fpv-intro.mjs.\n' + js + '\n';
  if (check) {
    if (readFileSync(dest,'utf8').replaceAll('\r\n','\n') !== result) throw Error(file + ' 与 FPV 源文件不一致');
  } else writeFileSync(dest, result);
}
console.log(check ? '已确认三份开场模块与 FPV 一致' : '已同步 FPV 开场模块');
