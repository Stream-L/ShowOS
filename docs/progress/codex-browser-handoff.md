# Codex 应用交接提示词

将下面整段粘贴到打开本工作区的 Codex 应用中：

```text
继续 ShowOS（晚会姬）项目的 P0 原型浏览器验收。

工作目录：C:\Users\STREAM\Desktop\社团\晚会姬3.0

本次只做浏览器验收和必要的原型修复，不开始 Electron、React、SQLite、
WebSocket 等生产功能实现，也不要安装生产依赖。

开始前完整阅读：
1. AGENTS.md
2. docs/progress/iteration-0001-foundation-and-p0.md
3. docs/product/glossary.md
4. docs/product/mvp-scope.md
5. docs/architecture/system-architecture.md
6. docs/architecture/data-model.md
7. docs/prototypes/p0/README.md

使用 browser:control-in-app-browser 技能和 Codex 应用内 Browser，打开：
- docs/prototypes/p0/index.html
- docs/prototypes/p0/runtime.html

验收桌面视口 1440x900、1280x800，以及岗位终端移动视口 390x844。

逐项操作并截图确认：
1. 节目列表选择、名称/分类/运行方式/时长编辑。
2. “切换与开场”的准备画面、手动/自动开始、结束画面选择及流程摘要。
3. 主屏资源和舞台副屏 HTML 小组件资源是否被清楚地表达为独立完整输出。
4. 工程概览中的 Show 目录路径和“打开其他 Show”弹窗。
5. 资源池路径、重新扫描目录和导入文件入口。
6. “岗位与指令”中每个岗位卡片的岗位设置弹窗、终端显示项和跨节目指令。
7. 节目详情中岗位指令的二级编辑弹窗。
8. “打开中控窗口”是否打开独立窗口；若 file 页面弹窗受限，直接打开
   runtime.html 继续验收并记录限制。
9. 独立中控初始状态必须是：歌曲已预载、主屏黑场、等待手动开始；舞台副屏
   仍显示 HTML 报幕小组件。
10. 点击开始、暂停、继续、手动结束、准备下一节目，检查状态、计时、主屏监看、
    舞台副屏、岗位终端预览和最近事件是否一致。
11. 移动视口只显示岗位终端，不出现工程编辑界面。

重点检查中文文字截断、按钮溢出、内容重叠、弹窗高度、滚动、固定尺寸组件跳动、
对比度和现场控制按钮的辨识度。不要为了美化改成营销页，也不要加入装饰性渐变。

发现问题时使用 apply_patch 做小范围修复，保留现有架构与术语。修复后重新截图，
并运行：
- node --check docs/prototypes/p0/app.js
- node --check docs/prototypes/p0/runtime.js

最后报告：验收过的视口、完成的点击路径、截图结论、修改文件、仍存在的限制。
```

