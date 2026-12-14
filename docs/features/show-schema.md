# 统一工程格式、领域规则与 v8 至 v16 数据迁移

ProjectStore.open → migrate → getConfig。升级以 v16 为终点，测试请先复制旧工程。编辑器 handleProjectChange 保存排队中的修改，主进程 selectAndReplaceProject 在确认后切换存储，BarrageServer.resetForProject 清空上一场状态。

## 新建和切换 Show

```text
工程概览      [切换 Show] [新建 .show]
新建          选择保存位置，填写工程名称
切换          选择已有 .show 或 .showos 工程目录
```

「新建 .show」会创建独立目录并切过去，包含一个待配置的节目。「切换 Show」打开已有工程；中控或舞台输出打开时，确认后切换。原工程运行记录保留在原目录。
