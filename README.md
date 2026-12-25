# sourceaudit-desktop

[![CI](https://github.com/GeWu-academy/sourceaudit-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/GeWu-academy/sourceaudit-desktop/actions/workflows/ci.yml)
[![Release](https://github.com/GeWu-academy/sourceaudit-desktop/actions/workflows/release.yml/badge.svg)](https://github.com/GeWu-academy/sourceaudit-desktop/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

本地优先的源码安全审计桌面客户端（Electron 薄壳 + 内置 [GeWu-academy/sourceaudit](https://github.com/GeWu-academy/sourceaudit) 纯静态内核）。

- **授权本地文件夹即扫**：通过系统原生目录选择器或直接拖拽文件夹 / `.zip` 授权扫描，支持随时撤销授权；主进程对每次源码预览与外部打开做严格 `realpath` 目录边界校验，拒绝符号链接逃逸与前缀越权。
- **纯本地离线、零 LLM**：所有分析在本地 Worker 线程执行，源码不上传云端、不执行目标代码、不消耗 Token。
- **三栏污点链工作台**：
  - 左侧：已授权工作区列表、最近扫描严重度摘要、深浅主题切换。
  - 中间：三档扫描预设（`精准复核` / `仅高危` / `全量深度`）、额外排除 glob 与外挂 `--rules` JSON 规则包、严重度与规则类型筛选、`↑/↓` 键盘浏览、实时进度条与一键取消。
  - 右侧：交互式污点传播链路（**① 污点来源 → ② 跨文件调用点 → ③ 危险触发点**），点击任意节点直接跳转到对应文件或 ZIP 条目并高亮代码行，附修复建议、文件管理器/编辑器跳转与一键复制摘要。
- **基线对比与报告导出**：复扫同一工作区自动标出 `较上次 +N 新增 / -M 已消除`；已确认误报按工作区持久化忽略；支持导出离线交互式 **HTML**、**Markdown** 和 **JSON** 报告。

## 下载安装包（免装 Node.js）

直接前往 [**Releases**](https://github.com/GeWu-academy/sourceaudit-desktop/releases) 下载对应平台成品包（已随包内置 `sourceaudit` 引擎）：

| 平台 | 文件 | 说明 |
| --- | --- | --- |
| macOS Apple Silicon (M 系列) | `SourceAudit-*-mac-arm64.dmg` / `.zip` | 拖入 Applications 即可 |
| macOS Intel | `SourceAudit-*-mac-x64.dmg` / `.zip` | 拖入 Applications 即可 |
| Windows 64 位（安装版） | `SourceAudit-*-win-x64-setup.exe` | 支持自定义安装路径与快捷方式 |
| Windows 64 位（便携版） | `SourceAudit-*-win-x64-portable.exe` | 双击即用，免安装 |

> **未签名首次打开提示**：
> - **macOS**：若系统提示“无法验证开发者”或“已损坏”，拖入 `/Applications` 后在终端执行 `xattr -cr /Applications/SourceAudit.app` 即可打开。
> - **Windows**：若 SmartScreen 拦截，点击「更多信息」→「仍要运行」。

## 从源码运行与本地打包

需要 **Node.js ≥ 18**。开发模式按顺序自动探测核心引擎：`SOURCEAUDIT_HOME` → `process.resourcesPath/sourceaudit` → `./vendor/sourceaudit` → 同级 `../sourceaudit` → `node_modules/sourceaudit` → `PATH` 中的 `sourceaudit` 软链。

```bash
git clone https://github.com/GeWu-academy/sourceaudit.git
git clone https://github.com/GeWu-academy/sourceaudit-desktop.git

cd sourceaudit-desktop
npm install
npm test
npm start

# 本地打包（会自动把核心引擎打入包内）
npm run pack:mac         # macOS arm64 + x64 (.dmg / .zip)
npm run pack:mac:arm64   # 仅当前 Apple Silicon (.dmg / .zip)
npm run pack:win         # Windows x64 (setup.exe + portable.exe)
```

## 安全模型与边界

- 渲染进程启用 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false` 与严格 CSP，禁止外部导航与弹窗。
- 本工具复用 `sourceaudit` 的轻量行级污点与两阶段跨文件摘要引擎，非完整 AST/CFG/类型系统；静态扫描“无发现”不代表代码绝对安全，结果仍需结合业务逻辑人工复核。

## 许可

[MIT License](LICENSE)
