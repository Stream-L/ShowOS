# 增加 Windows x64 一键便携构建

scripts/package-portable.mjs 中 buildPortable 按桌面依赖选择 ws。仓库根目录存在 block_words.txt 时随包复制。仅当根清单 showosDefaultShow 为 true 时打包默认模板，两份文件缺一即停止构建。

## Windows x64 便携版

在已安装锁定依赖的 Windows x64 构建机上，先构建，再生成便携目录。

```powershell
corepack pnpm build
node scripts/package-portable.mjs
```

也可用 `corepack pnpm package:portable:win` 执行上述两步。默认输出为
`out/ShowOS-portable-win-x64`。可向打包脚本传入
`--output <新目录>` 指定其他输出路径。

把便携目录整体压缩分发。接收电脑解压后双击 `启动ShowOS.cmd`，
无需安装 Node.js、Corepack 或依赖，也无需现场重新构建。需要公网
弹幕时使用同目录的 `启动ShowOS-公网弹幕.cmd`。
