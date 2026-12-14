# 支持工程保存、另存为与恢复最近工程

工程概览右下角可保存或另存为。ProjectStore.saveAs 先生成一致的数据库副本再复制资源，成功后切换。openStartupProject 优先打开显式路径，其次读取 last-show.json，失败时进入默认工程选择。
