# sourceaudit-desktop

[![CI](https://github.com/GeWu-academy/sourceaudit-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/GeWu-academy/sourceaudit-desktop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

本地优先的源码安全审计桌面客户端（Electron 薄壳 + 直接复用 [GeWu-academy/sourceaudit](https://github.com/GeWu-academy/sourceaudit) 纯静态内核）。

- **授权本地文件夹即扫**：通过系统原生目录选择器或直接拖拽文件夹 / `.zip` 授权扫描，支持随时撤销授权；主进程对每次源码预览与外部打开做严格 `realpath` 目录边界校验，拒绝符号链接逃逸与前缀越权。
- **纯本地离线、零 LLM**：所有分析在本地 Worker 线程执行，源码不上传云端、不执行目标代码、不消耗 Token。
- **三栏污点链工作台**：
  - 左侧：已授权工作区列表、最近扫描严重度摘要、深浅主题切换。
  - 中间：三档扫描预设（`精准复核` / `仅高危` / `全量深度`）、额外排除 glob 与外挂 `--rules` JSON 规则包、严重度与规则类型筛选、`↑/↓` 键盘浏览、实时进度条与一键取消。
  - 右侧：交互式污点传播链路（**① 污点来源 → ② 跨文件调用点 → ③ 危险触发点**），点击任意节点直接跳转到对应文件或 ZIP 条目并高亮代码行，附修复建议、Finder/编辑器跳转与一键复制摘要。
- **基线对比与报告导出**：复扫同一工作区自动标出 `较上次 +N 新增 / -M 已消除`；已确认误报按工作区持久化忽略；支持导出离线交互式 **HTML**、**Markdown** 和 **JSON** 报告。

## 快速开始

需要 **Node.js ≥ 18**。客户端直接复用本地 [sourceaudit](https://github.com/GeWu-academy/sourceaudit) 引擎，按以下顺序自动探测引擎目录：

1. 环境变量 `SOURCEAUDIT_HOME`
2. `./vendor/sourceaudit`
3. 同级目录 `../sourceaudit`
4. `node_modules/sourceaudit`
5. `PATH` 中已安装的 `sourceaudit` 命令所指向的源码目录

```bash
# 推荐：将核心引擎与桌面端克隆到同一父目录
git clone https://github.com/GeWu-academy/sourceaudit.git
git clone https://github.com/GeWu-academy/sourceaudit-desktop.git

cd sourceaudit-desktop
npm install
npm test
npm start
```

如核心引擎放在其他路径，可直接通过环境变量指定：

```bash
SOURCEAUDIT_HOME=/path/to/sourceaudit npm start
```

## 安全模型与边界

- 渲染进程启用 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false` 与严格 CSP，禁止外部导航与弹窗。
- 本工具复用 `sourceaudit` 的轻量行级污点与两阶段跨文件摘要引擎，非完整 AST/CFG/类型系统；静态扫描“无发现”不代表代码绝对安全，结果仍需结合业务逻辑人工复核。

## 许可

[MIT License](LICENSE)
