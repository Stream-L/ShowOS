# 实现双轨时间轴编辑、现场片段定位和连续播放

TimelineEditor.commit 规范片段。TimelineStage.tick 驱动媒体，matchesTimelineProgress 丢弃过期回报。dispatchStageCommand 在暂停时携带舞台游标。

## 实验分支的节目时间轴

在「节目流程 → 主屏输出」点击「时间轴编辑」。首次进入会把原有视频、图片或音频作为第一项。点击「添加素材」打开资源选择窗口，可搜索并勾选多个文件，再在画面轨和音频轨上拖动排序、裁剪或输入精确秒数。点击「返回普通模式」会显示素材清单，时间轴的片段和时序仍保存在 Show 中。再次进入「时间轴编辑」可恢复原有编排。同轨允许留空。拖动边缘超过源文件可用时长时，片段会停在时长上限。同轨片段仍需错开。调整时长会保留裁入点，默认从源媒体第 0 秒开始播放。末尾图片可保持到节目结束。外部音频覆盖的视频时段标有静音条纹。

中控可先启动对应的舞台输出，再开始节目。素材进度跟随舞台播放器。拖动进度条后点击「跳转到此处」应用位置。右键片段选择「强制跳入此片段」会载入片段起点。播放中跳入后等候继续。准备中跳入保留准备画面，开播后从该片段开始。素材播完后由中控手动结束。

独立副屏可按相同步骤编辑自己的时间轴。跟随模式继续使用主屏节目设置的副屏素材。实验分支使用单独的本机项目历史。请用测试 Show 或工程副本验证。启用实验版会将打开的工程升级到数据库版本 16。

## Experimental two-track timeline

```text
筹备 · 主屏输出       [时间轴编辑]   或   [返回普通模式] [添加素材]
                     00:00         00:05            00:20
画面轨                [开场海报]     [视频───────────────]
音频轨                [伴奏──────────────]
片段                  起点 [5.0 s]  裁入 [0.0 s]  时长 [15.0 s]
切换与开场            [准备画面]     [开始方式]      [结束画面]

中控 · 素材进度       00:08.0 / 00:20.0       视频 · 外部伴奏
                     [只读时间轴] [跳转到此处]
片段右键              [强制跳入此片段]
```

「添加素材」打开宽屏资源选择窗口，可按文件名或路径搜索，勾选多条资源后批量添加。普通模式用清单显示同一份已保存的片段，重新进入「时间轴编辑」可继续调整。

The ruler, separate track headers, and edge snapping follow
[Kdenlive's timeline interaction](https://docs.kdenlive.org/en/user_interface/timeline.html)
and [Shotcut's snapping workflow](https://forum.shotcut.org/t/about-the-timeline/12952).
ShowOS preserves its own preload, stop, and operator confirmation rules. The
timeline uses a single visual and external audio track per independently
controlled output.
