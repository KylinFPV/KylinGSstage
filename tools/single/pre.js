// 单文件 HTML 构建入口的前置模块：把引擎静态打进同一 bundle，并暴露给 app.js 的懒加载入口。
// 必须在 src/app.js 之前执行（tools/single/entry.js 的 import 顺序保证）。
import * as engine from '../../engine/index.js';
window.__KYLIN_SINGLE__ = Object.assign(window.__KYLIN_SINGLE__ || {}, { single: true, engine });
