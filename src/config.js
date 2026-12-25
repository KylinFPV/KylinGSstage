// 程序常量与默认配置：与机器、账号、盘符无关。
import { FOV_MIN_DEG, FOV_MAX_DEG, FISHEYE_START_DEG, FISHEYE_FULL_DEG, LITTLE_PLANET_FOV_DEG } from './fov.js';

export const APP_VERSION = '0.0.09';

// 吸附步进：位置步长 = 场景跨度(objects.scale) × posFactor；缩放每档 0.05；旋转每档 15°
export const SNAP = { posFactor: 0.02, scale: 0.05, rot: 15 };

export const ENGINE_MODULE = new URL('../engine/index.js', import.meta.url).href;

// 资源默认路径（相对页面根）。URL 参数可覆盖。
export const DEFAULTS = {
  contentUrl: null,
  skyboxUrl: './data/skybox.webp',
  renderer: 'webgpu', // ?webgl 可切换
};

// 小行星/鱼眼俯视取景：相机高度 = 密集主体半径(coreRadius) × 该系数（太小会被近处 splat 糊满屏）
export const PLANET_DISTANCE_FACTOR = 2.0;

// 视野控制：FOV 单位为度；鱼眼从 120° 开始线性增强，135° 起满强度（纯鱼眼），360° 为完整球面小行星
// 渐变与投影矩阵镜头参数见 src/fov.js（复用 KylinGSFPV 实现）
export const FOV_LIMITS = { min: FOV_MIN_DEG, max: FOV_MAX_DEG, default: 115 };
export const FISHEYE_RAMP = { start: FISHEYE_START_DEG, full: FISHEYE_FULL_DEG };

// 视角预设（fov 预设按钮）：topView 为俯视取景（小行星配方）
export const VIEW_PRESETS = [
  { id: 'planet', label: '小行星', fov: LITTLE_PLANET_FOV_DEG, topView: true },
  { id: 'ultra', label: '超广角', fov: 150 },
  { id: 'wide', label: '广角', fov: 95 },
  { id: 'normal', label: '标准', fov: 65 },
];

// 基础 settings v2：不写死相机位姿，由引擎按场景包围盒自动框选（小行星视角）。
export function baseSettings(skyboxUrl = DEFAULTS.skyboxUrl, annotations = [], color = [0.05, 0.07, 0.1]) {
  return {
    version: 2,
    tonemapping: 'linear',
    highPrecisionRendering: true,
    background: {
      color,
      skyboxUrl: skyboxUrl || null,
    },
    postEffectSettings: {
      sharpness: { enabled: true, amount: 0.5 },
      bloom: { enabled: false, intensity: 0.1, blurLevel: 2 },
      grading: { enabled: false, brightness: 1, contrast: 1, saturation: 1, tint: [1, 1, 1] },
      vignette: { enabled: false, intensity: 0.5, inner: 0.3, outer: 0.75, curvature: 1 },
      fringing: { enabled: false, intensity: 0.5 },
    },
    animTracks: [],
    cameras: [],
    annotations,
    startMode: 'default',
  };
}
