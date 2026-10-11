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
