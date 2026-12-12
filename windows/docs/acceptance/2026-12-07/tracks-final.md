# 阶段 2、5、7 验收记录

2026-12-07，Windows 测试环境，Chrome、D3D11 GPU 和本机 Rust 命令。建议新增勾选 **2.3、2.4、5.3、7.1**。此前已勾选的 2.1、2.2、5.1、5.2、7.2、7.3 保留。以下按测试覆盖范围记录结果。

## 轨道和旧工程

| 编号 | 实现和证据 |
| --- | --- |
| 2.1、2.2 / B01 | 独立刻度、主轨、六组辅助轨按内容显示。镜头合并展示，旧工程局部停用仍按原子轨处理，合并按钮显示混合状态。固定主轨时滚动辅助区，取消固定后主轨随内容滚动。 |
| 2.3 / B02 | Chrome 分别使用 1280 × 800、150% 和 1550 × 960、100%。一小时工程含 600 条字幕和 40 条重叠图文。纵向滚到底、横向跳到末尾和返回、缩放、拖动、折叠均通过。拖动期间锁定已有行，复制对象临时追加行，释放后重新排布。折叠显示数量和时间摘要。长轨只挂载视区及两侧缓冲区，框选时恢复全范围。测试检查首尾对象出现、固定区坐标、轨头同步、拖动时纵坐标稳定、释放后回收空行。 |
| 2.3 / B03 | Chrome 拖动图文轨头、停用、重开，确认显示顺序和停用状态保留，原有摄像头运镜停用标志不丢失。停用撤销通过。视觉顺序另由对象控制，[混排验证](layer-order.md)覆盖遮挡、隐藏锚点和旧顺序。 |
| 2.4 / B04 | 旧偏好优先保留明确的聚焦轨位置。只有旧镜头子轨时按最先出现的位置映射。旧图文组缺席时放到叠加前。原生测试生成无 layer 字段的双屏旧格式文档，加载、另存为独立工程、重开，逐项比对字幕、书签、图文、录制事件、关联、停用标志和遮罩。暂停在 0.5 秒，GPU 输出逐像素相等。该样本覆盖 Windows 旧字段，未遍历历史版本或损坏文件。 |

## 文本与按键

| 编号 | 实现和证据 |
| --- | --- |
| 5.1、5.2 / E01 | 录制事件经源片段切点、空隙、定格、重复、变速和多来源映射。测试从原生另存后的 JSON 读取 Ctrl + S，原始时间 0.30 秒，双倍速后为 0.15 秒。按键设置只管理显示。真实编码中的按键显隐对照见[导出样片](export-overlays/README.md)。使用合成录制事件，未另做硬件采集。 |
| 5.3 / E02、A05–A07 | Chrome 验证 M、T 与输入焦点，中文及含快捷键的文字，退格，连续和非连续多选，同位置书签切换，改色、批量编号、名称显示、跨搜索结果清空、删除取消和确认、撤销、重做。字幕时间列跳转、拖动、滚轮变长、精确时间、进入样式后返回搜索和复用同起点通过。插入裁短前句且不移动后句另有模型测试。 |
| 5.3 / E02 跟随 | 首次挂载时 React 父级引用可能尚未赋值，原先会漏订阅播放时钟。已改为从竖线自身定位列表。Chrome 使用可控时钟验证首次跟随、主动滚动暂缓、跳转恢复和输入保焦。 |
| 5.3 / E03 | Chrome 实际点击复制目录并核对剪贴板，仅规范 Windows 换行差异。复制失败不再提示成功。SRT 只含非空字幕，图文和书签不混入。实际 Rust 文件命令验证 UTF-8 BOM、中英多行、大小写扩展名和错误扩展名拒绝。异步导入在项目或时间轴切换后取消写入。未自动操作系统文件选择器。 |

## 时间关联与空间跟随

| 编号 | 实现和证据 |
| --- | --- |
| 7.1 / G01 时间 | 新生成且归属于片段的自动镜头建立关联。手动对象可批量关联、解除。分割、移动、变速与波纹通过时间轴测试。移除目标时保留手工内容和缺失提示，原目标缺失、部分裁切或跨片段时引导定位复核。追加录制时保留图文并重映射媒体锚点。Chrome 在同一组箭头和遮罩上操作两类关联，重开后解除空间跟随仍保留时间关联，再解除时间关联并撤销。 |
| 7.1 / G01 空间 | 新建固定区域与指向素材的箭头记录绑定帧。普通 Logo 保持画布固定。指针、点击、自动聚焦与空间映射使用相同的媒体变换。模型测试覆盖镜像、37° 旋转、聚焦、解绑后坐标连续、重新绑定及缺失目标。双屏原生测试在暂停状态验证镜像和 180° 旋转后的遮罩位置。 |
| 7.2 / G02 | 本轮复跑主题回归，验证分项和局部覆盖。浏览器主题应用和保存记录见[总验收](README.md)。 |
| 7.3 / G03 | 本轮复跑章节建议测试。四章样例的步骤统计、局部采用和撤销见[总验收](README.md)。样例仅代表对应录制。 |

双屏素材以红、绿区分。白色 Logo 固定在上方，黑色遮罩随红色屏幕移动。

| [旧工程](track-frames/legacy.png) | [另存重开](track-frames/copy.png) | [水平镜像](track-frames/mirror.png) | [旋转 180°](track-frames/rotated.png) |
| --- | --- | --- | --- |
| ![旧工程](track-frames/legacy.png) | ![重开](track-frames/copy.png) | ![镜像](track-frames/mirror.png) | ![旋转](track-frames/rotated.png) |

**隐私复核边界**　空间跟随依据画面几何关系，无法识别画面中独立移动的敏感内容。旋转使圆角或椭圆遮罩可能漏角时使用外接矩形保守覆盖。多屏自动聚焦以片段中点估计屏幕边界，持续运镜或跨来源剪切后应复核。删除、替换、裁短或解绑后请检查实际遮挡。

## 复测

在 Windows 项目目录执行。浏览器脚本需要 Python Playwright 和本机 Chrome，会向剪贴板写入测试章节目录。GPU 测试需要随附 FFmpeg 和可用 D3D11 设备，检查日志确认没有跳过。

```powershell
python tests/browser/tracks-final.py
node tests/track-follow.mjs
foreach ($name in "editor-frame","effect-selection","timeline-interactions","timeline-workflow","timeline-gaps","effect-library","inspector-kit","performance-regressions","project-sources","timeline-objects","chapter-suggestions","presentation-themes") {
  node "tests/$name.mjs"
}
$env:DOGSC_FFMPEG = (Resolve-Path src-tauri/resources/runtime/ffmpeg.exe).Path
$env:DOGSC_FFPROBE = (Resolve-Path src-tauri/resources/runtime/ffprobe.exe).Path
$env:PATH = "$(Split-Path $env:DOGSC_FFMPEG);$env:PATH"
cargo test --locked --manifest-path crates/dogsc-core/Cargo.toml
cargo test --locked --manifest-path crates/dogsc-media/Cargo.toml --test track_roundtrip -- --nocapture
cargo test --locked --manifest-path crates/dogsc-media/Cargo.toml --lib linked_mask_rotates_and_mirrors_with_the_recording
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib srt_round_trip_preserves_utf8
```

最后将 track_roundtrip 打印目录下的 `copy/project.json` 文件路径作为参数传给 `node tests/track-follow.mjs`，复测原生保存与前端按键、章节、字幕读取之间的衔接。
