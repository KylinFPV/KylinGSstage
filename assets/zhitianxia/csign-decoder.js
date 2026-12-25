// 知天下 SOG csign 解码器（wasm-bindgen 胶水，来源：知天下前端 csign_decoder 模块）。
// 只依赖本地化的 csign_decoder_bg.wasm，不访问知天下前端资源。
// 用法：await initCsignDecoder('/assets/zhitianxia/csign_decoder_bg.wasm'); decodeCsign(envelope) -> { u, c, exp, ... }

let wasm = null;
let memoryView = null;
let passLen = 0;

const imports = () => ({
  __proto__: null,
  './csign_decoder_bg.js': {
    __proto__: null,
    __wbg___wbindgen_throw_344f42d3211c4765: (a, b) => { throw new Error(readStr(a, b)); },
    __wbindgen_cast_0000000000000001: (a, b) => readStr(a, b),
    __wbindgen_init_externref_table: () => {
      const t = wasm.__wbindgen_externrefs;
      const i = t.grow(4);
      t.set(0, undefined);
      t.set(i + 0, undefined);
      t.set(i + 1, null);
      t.set(i + 2, true);
      t.set(i + 3, false);
    },
  },
});

function mem() {
  if (memoryView === null || memoryView.byteLength === 0) {
    memoryView = new Uint8Array(wasm.memory.buffer);
  }
  return memoryView;
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
const encoder = new TextEncoder();
function readStr(ptr, len) {
  return decoder.decode(mem().subarray(ptr >>> 0, (ptr >>> 0) + len));
}

function takeExternref(i) {
  const v = wasm.__wbindgen_externrefs.get(i);
  wasm.__externref_table_dealloc(i);
  return v;
}

function passStr(str) {
  const bytes = encoder.encode(str);
  const ptr = wasm.__wbindgen_malloc(bytes.length, 1) >>> 0;
  mem().subarray(ptr, ptr + bytes.length).set(bytes);
  passLen = bytes.length;
  return ptr;
}

function instantiate(moduleOrBytes) {
  const mod = moduleOrBytes instanceof WebAssembly.Module ? moduleOrBytes : new WebAssembly.Module(moduleOrBytes);
  const inst = new WebAssembly.Instance(mod, imports());
  wasm = inst.exports;
  memoryView = null;
  wasm.__wbindgen_start();
  return wasm;
}

/** 同步初始化：传入 wasm 字节或 WebAssembly.Module。 */
export function initCsignDecoderSync(moduleOrBytes) {
  if (!wasm) instantiate(moduleOrBytes);
  return wasm;
}

/** 异步初始化：传入 wasm 的 URL / Request / Response / 字节。 */
export async function initCsignDecoder(source) {
  if (wasm) return wasm;
  const data = typeof source === 'string' || (typeof Request !== 'undefined' && source instanceof Request) || (typeof URL !== 'undefined' && source instanceof URL)
    ? await fetch(source).then((r) => {
        if (!r.ok) throw new Error(`csign wasm load failed: ${r.status}`);
        return r.arrayBuffer();
      })
    : source;
  const { instance, module } = await WebAssembly.instantiate(data, imports());
  wasm = instance.exports;
  memoryView = null;
  wasm.__wbindgen_start();
  return wasm;
}

/** 解码 E1.* 加密信封，返回 { v, u, c, exp, ... }；u 为 SOG 直链，c 为 X-CDN-Csign 值。 */
export function decodeCsign(envelope) {
  if (!wasm) throw new Error('csign decoder not initialized');
  const ptr = passStr(String(envelope));
  const len = passLen;
  const out = wasm.decode_csign(ptr, len);
  const [a, b, err, isErr] = out;
  if (isErr) throw takeExternref(err) ?? new Error('csign decode failed');
  try {
    return JSON.parse(readStr(a, b));
  } finally {
    wasm.__wbindgen_free(a, b, 1);
  }
}
