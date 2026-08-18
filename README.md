# ShowOS（晚会姬）

ShowOS 是一套面向校园活动和中小型舞台演出的 Windows 优先中控系统。它以节目而不是媒体文件为运行单位，将节目编排、舞台画面、音频、岗位提示和现场状态统一在一套可迁移的 Show 工程中。

> 当前项目仍处于开发阶段，以源码方式运行，尚未提供面向普通用户的正式安装包。请勿在未经完整彩排和设备验证的情况下直接用于正式演出。

## 主要能力

- 创建和打开独立的 `.showos` 工程，集中管理节目、角色、指令与本地资源；
- 独立的工程编辑窗口和 Runtime 中控窗口；
- 准备、开始、暂停、继续、结束和跳转节目，并持久化运行事件；
- 主屏与舞台副屏独立输出视频、图片、文字、音频组合和受限的本地 HTML 小组件；
- 通过局域网向手机、平板和后台电脑提供只读、按岗位过滤的信息终端；
- 支持内网弹幕，以及可选的公网弹幕 Relay；
- Runtime 异常退出恢复、终端断线重连和资源预检；
- 核心媒体播放保持本地运行，场地网络中断不会停止主舞台输出。

ShowOS 中的核心关系是：

```text
Show -> Program -> Runtime -> Terminal Sync
```

桌面应用始终是 Runtime 状态的唯一权威来源。岗位终端只能接收信息，不能推进演出。舞台副屏面向观众，不会显示工作人员的内部指令。

## 环境要求

- Windows 10 或 Windows 11；
- Node.js 22、23 或 24；
- Corepack（随官方 Node.js 安装包提供）；
- 首次安装依赖时需要网络连接。

## 快速开始

在 Windows 上双击仓库根目录的 `启动ShowOS.cmd`。脚本会检查环境、安装缺失依赖、构建工作区并启动 Electron 应用。

也可以在 PowerShell 中执行：

```powershell
$env:COREPACK_HOME="$PWD\.corepack"
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm start:desktop -- --terminal-host=0.0.0.0 --barrage-host=0.0.0.0
```

仅检查环境和构建结果：

```powershell
.\启动ShowOS.cmd --check
```

将一个 `.showos` 工程目录拖到 `启动ShowOS.cmd` 上，可以直接打开该工程。Show 工程应独立保存在活动资料盘或其他工作目录中，不要提交到本仓库。

更完整的启动、局域网终端和公网 Relay 说明见 [`docs/running-showos.md`](docs/running-showos.md)。

## 开发命令

```powershell
# 开发模式启动 Electron
corepack pnpm dev:desktop

# 仅启动桌面端 Web 界面
corepack pnpm dev:web

# 构建所有包
corepack pnpm build

# 类型检查
corepack pnpm typecheck

# 运行测试
corepack pnpm test
```

项目使用 pnpm workspace，锁定的包管理器版本为 pnpm 10.15.0。

## 仓库结构

```text
apps/
  desktop/        Electron 主应用、本地服务、中控和舞台输出
  terminal/       岗位终端 Web 应用
  relay/          可选的公网弹幕中继服务
packages/
  domain/         框架无关的领域类型与 Runtime 状态转换
  protocol/       HTTP、SSE 与 Relay 协议
  project-store/  Show 工程持久化与数据库迁移
  ui/             共享界面基础组件
docs/
  architecture/   系统架构与数据模型
  product/        产品范围与术语
  progress/       迭代记录
  prototypes/     交互原型
deploy/relay/     公网弹幕 Relay 部署配置
```

开发约束和协作规则见 [`AGENTS.md`](AGENTS.md)，产品与架构基线见：

- [`需求文档.md`](需求文档.md)
- [`核心业务流程.md`](核心业务流程.md)
- [`docs/product/mvp-scope.md`](docs/product/mvp-scope.md)
- [`docs/product/glossary.md`](docs/product/glossary.md)
- [`docs/architecture/system-architecture.md`](docs/architecture/system-architecture.md)
- [`docs/architecture/data-model.md`](docs/architecture/data-model.md)

## 项目状态

仓库目前包含可运行的 Electron 实现、项目持久化、Runtime 控制、双舞台输出、岗位终端和弹幕基础设施，但仍属于开发版本。Windows 安装版、便携版以及完整发布流程尚未完成；各阶段交付和剩余限制记录在 [`docs/progress/`](docs/progress/) 中。

## 许可证

本项目采用 [PolyForm Noncommercial License 1.0.0](LICENSE) 授权。

你可以在许可证允许的范围内查看、使用、修改和分发源码，但**不得将本项目用于商业目的**。商业部署、收费服务、商业演出支持、面向客户的交付、产品集成，以及其他预期获得商业利益的使用，均应在使用前取得版权所有者的单独书面授权。超出许可范围的使用不受授权，版权所有者保留停止侵权和依法追究责任的权利。

PolyForm Noncommercial 属于“源码可用”许可证，不是 [Open Source Initiative](https://opensource.org/osd) 定义的开源许可证。如 README 与许可证正文存在差异，以 [`LICENSE`](LICENSE) 中的英文条款为准。

如需商业授权，请联系本项目版权所有者。
