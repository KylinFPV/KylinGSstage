# [KylinGSstage](https://github.com/KylinFPV/KylinGSstage)

KylinGSstage 用于浏览 3D 高斯泼溅（3DGS）场景。你可以环绕、飞行或步行查看场景，保存机位、摆放 3D 物体并截图。

Explore 3D Gaussian Splatting (3DGS) scenes in orbit, fly or walk mode. Save viewpoints, place 3D objects and capture screenshots.

**如果你是穿越机玩家，那么 [KylinGSFPV](https://github.com/KylinFPV/KylinGSFPV) 可能更适合你。** 它支持在 3DGS 场景中模拟穿越机飞行，也可以暂停飞行，取景和标注。

**If you fly FPV drones, [KylinGSFPV](https://github.com/KylinFPV/KylinGSFPV) may be a better fit.** Simulate drone flight in a 3DGS scene and pause to frame a shot or add annotations.

## 启动 / Launch

Windows 用户可解压文件夹后双击 KylinGSstage.exe。使用源码时需要 Python 3，Windows 运行 run.bat，macOS 运行 bash run.sh。

On Windows, extract the folder and open KylinGSstage.exe. To run from source, use Python 3 and run run.bat on Windows or bash run.sh on macOS.

## 打开场景 / Open a scene

**本地文件**　点击「打开场景」，选择电脑上的 3DGS 文件。文件选择器支持 `.sog`、`.ply`、`.gsaf`、`.splat`、`.ksplat`、`.spz` 和 `.lcc2`。

**Local files**　Choose **打开场景** and select a 3DGS file in one of the formats listed above.

**在线作品**　先在平台打开作品，复制浏览器地址栏里的链接。回到 Stage，点击下表中的对应按钮，粘贴链接或 ID，再点「加载场景」。在线作品需要联网，且你需要有权访问该作品。

**Online scenes**　Copy the scene URL from the platform. In Stage, choose the matching button below, paste the URL or ID and click **加载场景**. You need an internet connection and access to the scene.

| 平台 / Platform | 顶栏按钮 / Button | 示例链接 / Example URL | 也可只填 ID / ID only |
| --- | --- | --- | --- |
| [SuperSplat](https://superspl.at/) | SuperSplat ID | [superspl.at/scene/39e63ce9](https://superspl.at/scene/39e63ce9) | `39e63ce9` |
| [知天下 / Zhitianxia](https://3d.explorerglobal.cn/) | 知天下 ID | [3d.explorerglobal.cn/model/jlg97gxq](https://3d.explorerglobal.cn/model/jlg97gxq) | `jlg97gxq` |

SuperSplat 也支持 [view 链接](https://superspl.at/view?id=39e63ce9)。如果希望下次直接打开该作品，可在 Stage 页面地址后加上 `?scene=39e63ce9` 或 `?ztx=jlg97gxq`。分享链接时，保存在你浏览器里的检查点和物体不会随链接发送。

SuperSplat also accepts [viewer links](https://superspl.at/view?id=39e63ce9). Append `?scene=39e63ce9` or `?ztx=jlg97gxq` to the Stage URL to reopen an online scene directly. Shared URLs exclude the checkpoints and objects saved in your browser.

## 浏览与取景 / Navigation and framing

场景打开时，青蓝色扫描带逐步显现场景。无需等动画结束，随时操作即可接管镜头。初始水平视场角为 **115°**。

A blue scan gradually reveals the scene. You can take control of the camera immediately. The initial horizontal field of view is **115°**.

| 功能 / Control | 使用方法 / How it works |
| --- | --- |
| 环绕 / Orbit | 围绕场景旋转，观察整体布局。<br>Rotate around the scene to inspect its layout. |
| 飞行 / Fly | 自由穿行，用底部滑块调整移动速度。<br>Explore freely and adjust travel speed with the bottom slider. |
| 步行 / Walk | 从地面高度查看空间，需要场景提供碰撞数据。<br>Explore at ground level. Requires collision data. |
| 框选全景 / Frame scene | 按当前视场角把整个场景框入画面。<br>Fit the scene into the frame at the current FOV. |
| 重置 / Reset | 回到初始机位和默认视场角。<br>Restore the opening viewpoint and default FOV. |

**鼠标滚轮与视野滑块**　在画面上向上滚动可缩小视场角（FOV），向下滚动可扩大视场角，机位保持不变。支持 30°–360° 连续调节。底部滑条实时显示度数，停止调节 2 秒后淡出。

**Mouse wheel and FOV slider**　Scroll up over the scene to narrow the field of view or down to widen it without moving the camera. The range is 30°–360°. The bottom readout fades out two seconds after the last change.

**视野预设**　用「标准」65° 查看细节，「广角」95° 比较前后景，「超广角」150° 预览鱼眼构图。「小行星」会切换到俯视机位，呈现 360° 球面效果。

**Lens presets**　Use Standard (65°) for detail, Wide (95°) for foreground and background, or Ultra-wide (150°) for fisheye framing. Little Planet switches to a top-down, 360° spherical view.

## 保存机位与巡航 / Checkpoints and tours

在右侧「检查点」面板输入名称，点击「+ 保存视角」。点击列表中的名称可平滑回到该机位。保存多个机位后，点击「巡航」即可依次查看。例如，先保存入口、转角和出口，再巡航检查沿途的视线遮挡。

In the **检查点** panel, enter a name and choose **+ 保存视角**. Select a saved viewpoint to return to it smoothly. Use **巡航** to visit checkpoints in sequence. For example, save an entrance, a corner and an exit to check sightlines along a route.

## 放置与编辑 3D 物体 / Place and edit 3D objects

1. 点击「物体编辑」，选择几何体或三轴标尺，在场景中放置参考物。
2. 选中物体，拖动三轴手柄，或在面板输入位置、旋转角度和大小。还可以修改名称、颜色和不透明度。
3. 在「更多」里切换物体显隐，对比标注前后的画面。FOV 超过 120° 时可查看物体，编辑前请调回 120° 以内。

1. Choose **物体编辑** and place a shape or a three-axis ruler in the scene.
2. Drag the axis handles or enter position, rotation and scale in the panel. You can also change the name, colour and opacity.
3. Toggle object visibility under **更多** to compare the scene with and without annotations. Objects remain visible above 120° FOV. Set the FOV to 120° or less to edit them.

| 快捷键 / Shortcut | 编辑操作 / Action |
| --- | --- |
| `G` / `R` / `S` | 移动 / 旋转 / 缩放 · Move / Rotate / Scale |
| `X` / `Y` / `Z` | 锁定拖动轴 · Constrain dragging to an axis |
| `F` / `Ctrl+D` | 聚焦 / 复制 · Focus / Duplicate |
| `Ctrl+Z` / `Ctrl+Shift+Z` | 撤销 / 重做 · Undo / Redo |

## 背景与截图 / Backgrounds and screenshots

点击「背景」切换天空盒或纯色背景。收起右侧「面板」后，可在「更多」中进入全屏，或用「截图」将当前画面保存为 PNG。

Use **背景** to switch between a skybox and a solid background. Close the sidebar with **面板**, then choose **全屏** for fullscreen or **截图** to save a PNG under **更多**.

## 保存与交换标注 / Save and exchange annotations

**JSON 备份**　检查点和物体按场景保存在当前浏览器中。更换浏览器、切换站点或清理网站数据前，请在「检查点」面板点击「导出」，保存 JSON 文件。回到同一场景后用「导入」恢复。

**JSON backup**　Checkpoints and objects are stored per scene in this browser. Before switching browsers or sites or clearing site data, choose **导出** in the checkpoints panel. Open the same scene and choose **导入** to restore the JSON backup.

**CSV 交换**　在 Stage 和 [KylinGSFPV](https://github.com/KylinFPV/KylinGSFPV) 中打开同一份场景文件，用「导出 CSV」和「导入 CSV」交换 3D 物体。勾选物体时只导出勾选项，未勾选则导出全部。**导入 CSV 会替换当前物体列表，请先备份。**

**CSV exchange**　Open the same scene file in Stage and [KylinGSFPV](https://github.com/KylinFPV/KylinGSFPV). Export and import CSV to transfer 3D objects. Checked objects are exported if any are selected, otherwise all objects are exported. **Back up first. Importing CSV replaces the current object list.**

## 使用许可 / Permissions

知天下第三方 WASM 组件和天空盒图片的再分发授权尚待确认。请在使用或录制作品前确认场景授权。

Redistribution rights for the Zhitianxia WASM component and skybox image remain unconfirmed. Check scene permissions before use or recording.
