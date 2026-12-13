# 重排中控和概览，支持封面与节目阶段图片

工程概览 → 舞台输出 → 副屏也提供锁定与解锁。PhaseImageSetting 选择各阶段行为。saveCoverImage 更新封面，getProgramPhaseImage 选择运行时阶段图片。

## Show 封面和节目图片

1. 在「资源池」导入需要的图片。
2. 在「工程概览 → 舞台输出」选择 Show 封面。节目选择「使用屏幕默认图片」时会显示这张图。
3. 在「节目流程 → 切换与开场」分别设置「节目准备时」和「节目结束后」。选择「显示指定图片」后，可为该阶段选图。

准备画面显示期间，视频会预载并等待手动开播。缺少所选图片时，大屏显示黑场。副屏跟随主屏时沿用主屏节目选择的准备和结束图片。独立副屏可为自己的节目分别选图，并共用 Show 封面。中控已打开时，可在节目准备或结束后载入最新配置。

## Show cover and program images

```text
工程概览 → 舞台输出 → Show 封面     [缩略图] [选择封面]
节目流程 → 切换与开场
  节目准备时   [显示指定图片 ▾] [选择图片]
  节目结束后   [使用屏幕默认图片 ▾]  校园晚会.png
中控 → 准备节目   显示准备图片 → [开始并出画面] → 节目内容
中控 → 手动结束   显示结束图片
```

The image chooser shows project images. If the selected image is unavailable,
the output stays black during that phase.
