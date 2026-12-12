# 阶段 3 · 媒体、叠加与可复用片段

2026-12-07，Windows。以下结果分开记录编辑器行为和真实像素、音频验证。Chrome 使用临时工程，无原生文件 IPC。Rust 用随附 FFmpeg、GPU 合成器和真实工程包。

| 编号 | 结论与复现 |
| --- | --- |
| 3.1 · C01 | 图片、视频、可复用片段均通过主轨与叠加的数据往返。移动保留兼容参数和原声状态，复制默认静音。Chrome 在暂停状态实点水平翻转、取消跨轨确认、菜单复制、检查右侧叠加属性、Alt 拖入叠加轨再复制、连续两次撤销。取消未写入副本。跨轨时显示落点、时长、转场和关联数量。主轨使用舞台布局，叠加专属背景效果不随迁。 |
| 3.2 · C03 | 主轨和叠加共用镜像、外观、入场、持续动作、退场。声音按素材展示。修复一帧边界漏片、插入分割和左裁改变定格采样的问题。10 fps 实测 2 倍速第 0.1 秒插入定格，取源 0.2 秒，改采样至 0.4 秒，拉长再左裁。重开工程仍只有同一素材，采样 0.4 秒、持续 0.6 秒。导出后解码定格中段，声音峰值低于 0.001。 |
| 3.3 · C02 | 构建目录核到 15 个预编译着色器。主轨样式写入 50% 透明度，保存重开后导出 MOV，中心透明通道在 120–136，外侧为 0。另导出 combined.mov，主视频、第二路视频、可复用片段及旋转 30° 的蓝色图片同时存在，抽帧检查图片与底层。单独导出叠加轨检查两路像素、透明边缘和声音。叠加音量设为 25% 后，真实预览 PCM 峰值比例与 0.25 相差小于 0.01。 |
| 3.4 · C04 · D4 | 两个实例共享引用，独立副本生成新的片段 ID，直接、间接引用计数随之变化。保存内部修改前展示影响数量。真实 A → B → 父时间轴修改 A 裁剪后，父画面像素同步变化。主轨和叠加循环均被拒绝。可在子舞台选择透明背景，在实例裁剪中限定内容边界。独立副本复制当前片段，内部另行引用的素材和子片段继续共享。 |
| 3.5 · C05 | [D1 层级](layer-order.md)和[深色 MP4 样片](export-overlays/README.md)覆盖图文、媒体交错。跨轨测试构造转场和隐私遮罩，预测准确报告 1 个转场、1 个关联和 1 个遮罩。移出主轨后保留空隙与遮罩原始时间，失去目标的关联进入待检查列表。波纹、跟随和实际隐私遮罩几何另结合轨道专项 D2、D3 验收。 |

## 复测

在 windows 目录执行，原生测试先将 DOGSC_FFMPEG、DOGSC_FFPROBE 指向 src-tauri/resources/runtime 下对应程序，并把该目录加入 PATH。

```powershell
node_modules/.bin/tsc.cmd --noEmit
foreach ($name in 'media-placement','media-editing','clip-placement-ui','timeline-gaps','timeline-objects','project-sources','timeline-interactions','effect-inspector-sources','i18n-coverage') {
    node "tests/$name.mjs"
}
python tests/browser/media-placement.py
cargo test --locked --manifest-path crates/dogsc-core/Cargo.toml
cargo test --locked --manifest-path crates/dogsc-media/Cargo.toml --test compositor --test nested_timeline -- --nocapture
```

类型检查、九组前端测试、Chrome 场景、核心 148 项及两项合成集成测试通过。原生测试输出临时工程目录，可打开 styled.mov、freeze.mov、combined.mov 和 overlay.mov 复核。

本页未逐一实拖六种落点的 Alt 手势，未在独立监视器逐像素复测这些新样式，也未测长时间多路 4K 吞吐。静态媒体使用定格采样机制，无额外图片副本。
