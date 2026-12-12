# D04 自动聚焦、局部运镜和区域切换

2026-12-07 在 Windows 上通过。以下命令从 windows 目录运行。

- `cargo test --locked --manifest-path crates/dogsc-core/Cargo.toml auto_zoom` 通过 3 项。覆盖点击聚合、保留手动聚焦、异常坐标及重复素材定位。
- `cargo test --locked --manifest-path crates/dogsc-core/Cargo.toml --test autozoom_selection` 通过 21 项，检查所选片段的自动聚焦。
- `python tests/browser/motion-presets.py` 在 Chrome 加载编辑器和合成工程，通过时间轴选中对象并操作右侧面板。聚光灯、局部放大镜、隐私马赛克、纯色遮挡、景深虚化逐一切换，每次比较保存结果，只有区域样式改变。形状、范围、鼠标跟随和时间均保留，撤销恢复。
- 将已有自动聚焦的倍率从 1.6 调为 2 并撤销。在同一时间段应用 3D 左侧展示和摄像头讲师全屏，逐项验证标识、起止、进出时长及其他轨道保持，撤销后重新应用。第 2 秒屏幕四角和摄像头几何均发生变化，第 8 秒两者与第 0 秒完全相同。

生成算法由原生测试验证。浏览器从已有自动聚焦开始，检查交互与场景几何，无需摄像头设备。此次未单独对五种效果做编码后像素比对。
