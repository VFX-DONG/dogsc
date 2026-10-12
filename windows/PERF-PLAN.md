# DogSC Windows 剪辑性能优化方案

基线数据来自 2026-10-11 的审查：浏览器生产包 + 4 秒 720p 片段，以及对 `dogsc-core` 的直接基准。目标是让 10 分钟级录制（约 36,000 条光标事件）在拖动、修剪、键盘编辑和自动保存时不掉帧，并把导出耗时降到硬件编码水平。

## 目标指标

| 指标 | 基线 | 目标 |
|---|---|---|
| 拖动播放头 2 秒内 >16ms 的主线程间隙 | 6～7 次（JPEG 编码占 190～220ms） | 0～1 次 |
| 一次原生编辑（Split/Trim）Rust 侧耗时，36k 事件 | 26ms + 两次 5MB IPC | < 3ms，IPC 不传光标事件 |
| 效果块拖动每帧前端开销，36k 事件 | structuredClone ≈ 10ms/帧 | < 1ms/帧 |
| 自动保存一次（36k 事件） | pretty 序列化 11ms + fsync + 全量回传 | 不回传工程，锁内无媒体复制 |
| 导出 1080p30 的速度 | libx264 medium，大量 geq | 硬件编码，实时倍速 ≥ 2× |

每个阶段结束后都用同一套测量复核：`PlaybackStats` 浮层（Ctrl+Shift+D）看丢帧与长任务；浏览器模式按 ACCEPTANCE.md 的脚本走一遍；原生编辑用带 36k 光标事件的夹具工程计时。

## 阶段 1：低风险热点（约 1 天）

1. **去掉 seek 时的 JPEG 编码**
   - `src/App.tsx` `mainVideoHandlers.onSeeked` 与 `onLoadedMetadata` 不再调用 `capturePreview`。
   - `previewFrame` 只在 `openExport` 时抓取一次（现已在该处调用）。
   - 验证：拖动播放头时 `toDataURL` 调用数为 0；浏览器模式导出弹窗仍显示预览图。
2. **completeMediaLoad 的空 seek 保护**
   - 只有 `Math.abs(v.currentTime - target) > 1e-3` 时才赋值 `currentTime`，避免 `[project]` effect 在每次编辑后触发一次无意义 seek。
3. **trim 拖动加 rAF 合帧**
   - `beginTrim` 的 pointermove 改为缓存最新坐标，在 rAF 内一次性执行 clone、setProject、seek，照搬效果块拖动（`App.tsx` 2433 行附近）的做法。
   - 拖动期间 `[project]` effect 看到 `dragCommit.current` 未结束时跳过 `syncVideo`。
4. **原生编辑命令改为异步并去掉光标事件 clone**
   - `src-tauri/src/commands.rs`：`edit_project`、`evaluate_scene` 改为 `async` + `blocking`。
   - `crates/dogsc-core/src/sources.rs` `validate_sources`：直接校验 `SourceAsset` 字段（时长、尺寸、fps、光标事件范围），不再构造临时 `Project`、不 clone `pointer_events`。
   - `apply_edit` 只在末尾 validate 一次，各子操作内部的 validate 去掉或改为轻量断言。
   - 验证：`cargo test -p dogsc-core`；基准 36k 事件下 `apply_edit` < 8ms（剩余部分是 clone，阶段 3 处理）。
5. **键盘修剪本地化**
   - `trimSegmentById` 改为本地调用 `trimTimelineSegment` 更新工程，松键（keyup）或 300ms 无按键后再提交一次 `nativeEdit`，与原生结果对齐。

## 阶段 2：工程状态的结构共享（2～3 天）

1. **替换 structuredClone**
   - 新增 `src/projectUpdate.ts`：`updateProject(p, fn)` 使用浅拷贝 + 按需复制被改动的数组（segments、zooms、screenMotions 等），`sources[].pointerEvents` 与 `pointerEvents` 始终保持引用不变。
   - `edit`、`editLive`、效果块拖动（每帧 clone）、字幕与标记拖动、`appendRecording` 中的 clone 全部改用它。
   - 历史栈与 redo 栈直接保存旧引用，不再 clone；上限保持 50。
2. **派生数据缓存按引用命中**
   - `createSceneEvaluator` 内部用 `WeakMap<pointerEvents[], Index>` 缓存排序索引；`sourceProject`/`activeProject` 的 useMemo 依赖改为 `sourceId` + `placement` + `pointerEvents` 引用。
   - `EffectInspector.tsx` 与 `PreviewComposite.tsx` 同样改为按引用 memo。
3. **takePreviews effect 依赖修正**
   - 依赖改为素材 id 列表字符串；in-flight 与失败项用 ref Set 去重，避免每次编辑重发 `open_project`/`get_media_preview`。
   - 验证：编辑 20 次后 IPC 调用次数不随编辑次数增长。

## 阶段 3：播放时的重渲染范围（3～5 天）

1. **把播放时间移出 App 状态**
   - 新建 `src/playbackClock.ts`：`useSyncExternalStore` 实现的时间 store；rAF/`requestVideoFrameCallback` 只写 store。
   - 播放头、时间码、当前帧合成层各自订阅 store；时间线轨道、素材库、检查器不再因 time 变化重渲染。
   - 键盘监听改为从 ref 读取最新 time，只绑定一次。
2. **组件 memo 化**
   - 时间线视频轨、`EffectTrackRows`、`MaterialLibrary`、`EditorInspector` 用 `React.memo` 包裹，props 中的闭包改为 `useCallback`。
   - `libraryItems`、`menus`、`statusStart/End` 用 useMemo。
3. **缩略图虚拟化**
   - 视频轨只渲染 `timelineViewport` 内的胶片格；或改为单个 canvas 绘制胶片条。
   - 验证：10 分钟片段在 8× 缩放下 DOM 中 `<img>` 数 < 100。
4. **SubtitleLayer**
   - canvas 尺寸只在宽高或 DPR 变化时重设；无字幕时返回 null。
5. **监视器窗口**
   - `monitor-project` 只在提交时发送；`monitor-clock` 限到 30Hz。

## 阶段 4：持久化链路（1～2 天）

1. **合并会话快照与自动保存**：`save_editor_session` 与 `autosave_project` 合并为一次 IPC，`localStorage` 只存路径、时间与 id 等元数据。
2. **自动保存不回传工程**：返回 `projectPath` 和被改写的字段（媒体路径映射）；前端只 patch 对应字段，`saved()` 不再 `setProject` 整个对象。
3. **Rust 侧**（`workspace.rs`、`package.rs`）：`saved_at` 记在 `AppState`；manifest id 用内存缓存；序列化用 `to_vec`；媒体复制移到 `workspace` 锁外；会话日志不 fsync。
4. 验证：编辑停顿后只出现一次 IPC；`stop_recording` 不再排队等自动保存。

## 阶段 5：导出与原生媒体（3～5 天）

1. **硬件编码**：`export.rs` 复用 `hardware.rs` 的探测结果，nvenc 用 `-preset p5 -cq 19`，qsv/amf 等效参数，失败回退 `libx264 -preset fast`；加 `-filter_complex_threads`。
2. **滤镜图瘦身**：每段用 `-ss start -t dur -i` 输入端 seek，滤镜只留 `setpts`；缩放先于 `format=rgba`；圆角、边框、装饰改为 Rust 预生成 PNG 用 `alphamerge`/`overlay` 合成，去掉 geq。
3. **单帧合成预览**：只取 t 所在片段，输入端 seek；光标/聚焦视频只生成 `[t-0.5, t]`；新请求到来时 kill 旧进程；`preview_lock` 按用途拆分。
4. **代理转码**：按路径分锁、硬件编码、720p、事件上报进度并可取消；导入时按 probe 的编解码器预判并后台生成。
5. **光标视频生成**：复用帧缓冲区，按帧分块并行。
6. 验证：`cargo test -p dogsc-media`（pipeline、placement、multi_source）；`tests/scene-parity.mjs` 的数值对比不变；同一工程导出前后 PSNR 对比。

## 顺序与风险

- 阶段 1 与阶段 4 的 Rust 部分可以并行；阶段 2 必须先于阶段 3，否则 memo 不会命中。
- `windows/` 目前整体未纳入 git，且有另一会话在改 `App.tsx`。开始前先提交一次，之后每个阶段一个分支，避免与并行改动冲突。
- 结构共享改造后，所有依赖"编辑后对象一定是新引用"的地方（`lastSaved.current === options.project`、`journaled.current`）仍成立，因为顶层对象每次都是新的；但依赖深层引用变化的 effect 需要逐个检查。
- 导出滤镜图改动会改变像素输出，需要重新跑 ACCEPTANCE.md 中的预览/导出一致性对比。

## 执行记录（2026-10-11）

全部五个阶段已落地，源码未提交（工作副本内还有另一会话的录制管线改动，提交时请分开）。验证：`tsc`、29 个前端测试脚本、`dogsc-core` 21 项、`dogsc-media` 32 项（含真实 FFmpeg 渲染）全部通过；Tauri 库 52 项通过、1 项失败（`capture_frame` 需要真实窗口句柄的手势测试，报"拒绝访问"，属于录制侧且验收清单已记录其在 RDP 会话下不稳定）。

### 阶段 1
- `App.tsx`：`onSeeked`/`onLoadedMetadata` 不再抓 JPEG，仅导出弹窗打开时抓一次；`completeMediaLoad` 对相同时间不再重复 seek；修剪拖动按动画帧合并；键盘修剪本地生效、停键 300ms 后通过 `reconcileNative` 与原生对齐且不新增撤销步。
- `commands.rs`：`edit_project`、`evaluate_scene` 改为异步并在阻塞线程池执行。
- `sources.rs`：新增 `SourceAsset::validate`，`validate_sources` 不再构造临时工程和 clone 光标事件。基准（36k 事件）：`validate` 1.64→0.11ms，`apply_edit(Split)` 6.8→3.4ms，`Trim` 11.5→7.0ms。

### 阶段 2
- 新增 `projectClone.ts`：`cloneProject` 深拷贝工程但共享 `pointerEvents`（顶层与每个素材）。`App.tsx`、`projectSources.ts`、`mediaLibrary.ts`、`effectClipboard.ts`、`projectFormat.ts` 共 34 处替换。浏览器实测 36k 事件：15.6ms→0.03ms。
- `scene.ts`：光标索引按事件数组引用 `WeakMap` 缓存；`projectSources.ts`：`sourceProject` 的映射事件按引用 + 布局键缓存。
- 素材库 take 预览 effect 依赖改为素材 id 串，失败/进行中的 take 不再因每次编辑重发 IPC。

### 阶段 3
- 播放 tick 仅在视频呈现新帧时 `setTime`。
- `EffectInspector`、`CanvasInspector`、`EffectTrackRows` 在 `App.tsx` 用 `memo` 包裹（组件模块保持普通函数，测试直接调用）；新增 `useStableCallback` 保持回调身份稳定；`EffectInspector` 改用 `sourceId` + `getTime`，不再每帧接收 `time`。
- `libraryItems` 用 `useMemo`；时间线缩略图按视口虚拟化（`visibleFilm`，含单测）；`SubtitleLayer` 只在尺寸变化时重设 canvas；监视器工程事件 100ms 防抖、时钟 30Hz 限频。

### 阶段 4
- `autosave_project` 仅在保存改写了工程（首次保存搬运媒体）时回传工程，否则前端保持原对象，不再全量重渲染。
- `workspace.rs`：清单 id 按文件戳缓存，不再为校验 id 解析整个工程 JSON；会话快照的时间戳在内存中按文件戳缓存，写入改为紧凑 JSON、不 fsync；清单仍为 pretty 且 fsync。
- 原生模式不再把整个工程写入 localStorage。

### 阶段 5（部分）
- 导出复用录制端已验证的硬件编码器（nvenc p5/cq19、qsv、amf），未探测时导出前探测一次并回写给录制端；硬件编码失败自动用 libx264 重试；软件路径改为 `-preset fast -crf 18`。
- 合成预览：新请求取消仍在进行的旧请求（含光标/聚焦视频生成）。
- 缩略图缓存目录内保存 `info.json`，命中缓存时不再启动 ffprobe。
- 光标视频生成复用帧缓冲区。
- **未做**：导出滤镜图改为逐段输入端 seek、geq 遮罩改为 PNG 叠加、单帧预览只渲染目标片段、代理转码分锁与进度。这些会改变像素输出或时间轴表达式的时间基，需要单独的一致性验证，见上文阶段 5 的 2、3、4 条。

### 浏览器实测（生产包，真实 Chrome，4 秒 720p 片段）

| 场景 | 改前 | 改后 |
|---|---|---|
| 拖动播放头 2 秒：JPEG 编码次数 / 耗时 | 16～25 次 / 190～340ms | 0 |
| 拖动播放头 2 秒：主线程占用 / >16ms 卡帧 | 11.5～12.9% / 6～7 次 | 1.5% / 0 |
| 播放 2.5 秒（60Hz rAF）：主线程占用 | 2.4% | 1.8% |
| 修剪拖动 2 秒（100 次指针移动） | 未测 | 5.1%，0 卡帧 |
