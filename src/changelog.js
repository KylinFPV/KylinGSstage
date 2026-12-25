// KylinGSstage 版本更新记录：按版本倒序展示（顶栏点击版本号查看）。
// 新增版本时在数组最前面追加一条；version 与 config.js 的 APP_VERSION 对应。
export const CHANGELOG = [
  { version: '0.0.09', date: '2026-12-26', changes: [
    '鼠标滚轮调整视场角，保持机位不变。底部视野滑条在两秒后淡出。新增 Windows 启动快捷方式。',
    'Adjust FOV without moving the camera. The readout fades after two seconds. Added a Windows launcher shortcut.',
  ] },
  {
    version: '0.0.08f2b0',
    date: '2026-12-25',
    changes: [
      '开场跟随 FPV 默认机位与 115° 视场，原地运镜。点云、天空和扫描进度复用 FPV 实现。完成或接管后保留 Stage 控制。',
      'Match the default FPV position, 115° field of view, stationary pan and point/sky reveal. Stage controls resume after the intro or on input.',
    ],
  },
  {
    version: '0.0.08f1b0',
    date: '2026-12-25',
    changes: [
      '开场蓝色扫描光带、余辉和稀疏点云到完整场景的过渡带加宽至原来的两倍。保留 10 秒时长、运镜和随时接管。',
      'Doubled the blue scan width, trailing glow and point-to-splat transition. The 10-second duration, camera movement and manual takeover are unchanged.',
    ],
  },
  {
    version: '0.0.08',
    date: '2026-12-24',
    changes: [
      '10 秒星光重建采用大尺度不规则地面曲线、局部立面扰动和云状天空过渡，避免直线切割；单向约 55.4° 平滑运镜，绝对俯仰 -20°→+10°，保持开场正常眼高。完成或用户接管均连续衔接，重建不中断。',
      '10-second organic starlight reconstruction with broad curved ground lobes, local facade variation and cloud-like sky crossfade instead of a straight cut. One-way eased 55.4° sweep and absolute pitch -20° to +10° at the opening eye height. Completion and user takeover join seamlessly without interrupting reconstruction.',
      '与 KylinGSFPV 共用场景模块。单文件按内容区分，同名场景不再共用检查点和物体。旧标注经确认后复制，保留原记录。',
      '新选择优先，旧请求和过期的查看器不会覆盖新场景。切换文件或退出时释放旧文件地址，切换背景时继续使用当前文件。',
    ],
  },
  {
    version: '0.0.07f6',
    date: '2026-12-24',
    changes: [
      '新增单文件离线版：运行 node tools/build-single.mjs 生成 dist/KylinGSstage-single.html（约 5 MB），JS/引擎/CSS/wasm（csign、gsaf、zstd）/默认天空盒全部内联，双击以 file:// 打开即可使用，无需本地 HTTP 服务',
      '单文件版不内置示例 demo 场景：启动提示用「打开场景」选本地文件，或「SuperSplat ID」「知天下 ID」加载在线场景；本地文件完全离线，在线加载仍走 SuperSplat CDN / 知天下 API（需联网）',
    ],
  },
  {
    version: '0.0.07f5b4',
    date: '2026-12-24',
    changes: [
      'SuperSplat 场景首次取景改用场景自带的默认初始相机（settings.json 的 cameras[0].initial，v1 为 camera：position/target/fov），与 SuperSplat 打开时一致；知天下场景仍用知天下默认相机，本地文件仍为自动取景',
      '场景自带默认相机时不再依赖稳健包围盒测量（测量失败也能直接摆好相机），修复 SuperSplat 场景初始相机此前不生效的问题',
    ],
  },
  {
    version: '0.0.07f5b3',
    date: '2026-12-24',
    changes: [
      '知天下作品打开后按作品默认相机取景（showing_detail.info.camera：position、lookat 或 eulerAngles、fov；缺省取 openingCameras 中默认控制模式那项），与知天下查看器打开时一致；此前 8lyp4mzl 的自动取景会落进远景雾气',
      '切换到 SuperSplat 场景 / 本地文件时清空上一份知天下的默认相机与朝向状态',
    ],
  },
  {
    version: '0.0.07f5b2',
    date: '2026-12-24',
    changes: [
      '修复知天下作品上下颠倒：加载后把作品自身的朝向 modelRotate（showing_detail.info.modelRotate，缺省退回 SOG 的 voxel_params.world_rotate / [0,0,用户上传?180:0]）设到模型实体上，不再套用引擎对 SOG 默认的 (0,0,180) 翻转（jlg97gxq、8lyp4mzl 此前因此倒置，4l1qyr02 恰为 [0,0,180] 所以正常）',
      '切换到 SuperSplat 场景 / 本地文件时清空上一份知天下 SOG 状态（内容与朝向）',
    ],
  },
  {
    version: '0.0.07f5b1',
    date: '2026-12-23',
    changes: [
      '新增「知天下 ID」加载：顶栏输入知天下作品 ID 或链接（jlg97gxq、3d.explorerglobal.cn/model/<id>），从知天下公开接口取 csign 加密信封，本地 WASM 解码后以简单 GET（?csign= + no-referrer）拉取 SOG 加载',
      '支持 ?ztx=<ID> 深链直接打开，加载后地址栏同步 ztx 参数；按作品 ID 独立保存检查点与 3D 物体',
      'csign 为一次性鉴权，每次加载现取现解；口径与 KylinGSFPV v0.0.7 一致',
    ],
  },
  {
    version: '0.0.07f4b1',
    date: '2026-12-23',
    changes: [
      '新增 SuperSplat ID 加载：顶栏「SuperSplat ID」按钮输入场景 ID 或链接（superspl.at/scene/<id>、/s?id=、/view?id=）即可从 SuperSplat 公共 CDN 直接加载',
      '自动识别场景当前版本目录（v1–v64 窗口探测），按 lod-meta.json（流式 LOD）→ meta.json → scene.compressed.ply 顺序加载并自动回退；附带 scene.voxel.json 碰撞数据供步行模式使用',
      '支持 ?scene=<ID> 深链直接打开，加载后地址栏同步 scene 参数；按场景 ID 独立保存检查点与 3D 物体',
    ],
  },
  {
    version: '0.0.07f3b1',
    date: '2026-12-23',
    changes: [
      '软件更名为 KylinGSstage，新增作者署名 KylinFPV 及 B 站主页链接',
      '新增更新记录：点击顶栏版本号随时查看（支持 Esc 或点击遮罩关闭）',
      '新增「导入 CSV」：读取同格式 CSV 替换当前 3D 物体（兼容 KylinGSFPV 导出格式）',
      '修复非编辑视角下自定义 3D 物体不刷新/消失：物体增删改选后主动请求引擎重绘',
      '选中物体的三轴手柄、坐标轴与透明线框在正常环绕/飞行视角同样显示，可直接拖动修改；放置新物体仍在「物体编辑」模式',
      'CSV 导入导出与 KylinGSFPV 对齐「扫描根坐标系」口径：列顺序/类型中文标签/4 位小数/缺省名称一致，原始 TRS 原值读写不做换算',
    ],
  },
  {
    version: '0.0.07f2',
    date: '2026-12-23',
    changes: [
      '修复 FOV 滑动时画面闪动：镜头投影矩阵补丁改挂 framerender，避免被引擎同帧重算覆盖',
      '修复拖动鼠标旋转视角后鱼眼/超广角画面错误',
    ],
  },
  {
    version: '0.0.07f1',
    date: '2026-12-23',
    changes: [
      '飞行速度滑块同步等比缩放鼠标滚轮的飞行前进/后退步进（轨道滚轮缩放不受影响）',
    ],
  },
  {
    version: '0.0.07f0',
    date: '2026-12-23',
    changes: [
      '复用 KylinGSFPV 的 FOV 鱼眼渐变与像素各向同性镜头，FOV 30°–360° 平滑过渡',
      '120°–135° 由矩形透视线性渐变为鱼眼，≥135° 纯鱼眼；小行星预设升级为 360° 全球面',
      '鱼眼视野下自动关闭性能模式，回到 ≤120° 后自动恢复',
    ],
  },
  {
    version: '0.0.06f0',
    date: '2026-12-23',
    changes: [
      '选中物体新增半透明线框框架，拖动时橙色高亮并实时随动',
      '新增撤销/重做、复制、吸附、Shift 多选；快捷键 G/R/S、X/Y/Z、F、Ctrl+D、Ctrl+Z/Ctrl+Shift+Z/Ctrl+Y',
      '新增 XYZ 罗盘、比例尺、屏幕外方向指示；顶栏分组与「更多」菜单；右侧抽屉加宽并支持移动端覆盖式',
      '旋转环改为 3D 透视椭圆、新增等比缩放；CSV 导出增加场景/ID 列',
    ],
  },
  {
    version: '0.0.05f0',
    date: '2026-12-22',
    changes: [
      '选中物体显示 X/Y/Z 三轴手柄（X 红 → Y 绿 → Z 蓝），位置/大小/旋转三模式，拖动实时演算并同步字段',
      '选中高亮增强；支持物体改名与列表双击行内改名',
      '新增导出 CSV 与勾选批量导出；「物体编辑」按钮移至右侧 3D 物体区；右侧抽屉改为按钮开合',
    ],
  },
  {
    version: '0.0.04f0',
    date: '2026-12-22',
    changes: [
      '初始取景改为密度核心 + 径向分位半径，大场景打开即对准最密集主体',
      '鱼眼/全景视角下正常显示 3D 物体（SCENE_FISHEYE 顶点投影）',
      '新增 3D 物体显隐独立按钮；飞行模式新增 1–40 m/s 速度滑块',
    ],
  },
  {
    version: '0.0.03f0',
    date: '2026-12-22',
    changes: [
      '鱼眼小行星生效，新增 FOV 滑块（30°–360°）与「小行星 / 超广角 / 广角 / 标准」预设',
      '稳健包围盒剔除离群点；WebGPU 下保留 splat 中心点用于取景',
      '新增独立「物体编辑」模式，支持点选与拖动 3D 物体',
    ],
  },
  {
    version: '0.0.02f0',
    date: '2026-12-22',
    changes: [
      '支持在 3DGS 场景表面摆放 7 种几何体/三轴标尺',
      '支持点击表面/视野中心放置，颜色、透明度、位置/旋转/缩放编辑',
      '按场景 localStorage 持久化，统一 JSON 导入导出',
    ],
  },
  {
    version: '0.0.01f0',
    date: '2026-12-22',
    changes: [
      '初始版本：3DGS 场景加载与环绕 / 飞行 / 步行浏览',
      '检查点、巡航、截图、背景切换、性能模式；集成 SuperSplat Viewer 引擎',
    ],
  },
];
