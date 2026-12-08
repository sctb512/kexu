# 课序 · Kexu

面向学校教务的本地排课软件：导入任课、自动排课、手动调整，并持续更新同一份 Excel。

[官网与下载](https://sctb512.github.io/kexu-site/) · [预览版本](https://github.com/sctb512/kexu/releases) · [官网仓库](https://github.com/sctb512/kexu-site) · [发布流程](docs/publishing.md)

## 使用流程

1. 下载 Excel 模板，填写学期与作息、课程与任课。年级和科目按学校实际填写，教室可选。
2. 导入后直接在应用内修正数据，选择规则并自动排课。硬冲突必须为零才能采用。
3. 点击或拖动课程，预览可行换课及联动影响，再确认；支持撤销和恢复。
4. 基本确认后发布一次 Excel，后续应用内调课与显示设置更新绑定的同一个文件。文件被占用或外部修改时会提示处理。

首次启动无学校数据，无需注册，不依赖远程服务。学校资料保存在本机。

## 下载与当前状态

提供同一版本的五种完整离线安装包：

- macOS M 系列、Intel 和通用 `.dmg`。
- Windows x64 和 ARM64 `.exe`。

安装包自带求解、Excel 与数据库服务，不需要另装 Python、Rust 或 Node.js。Mac 通用版为两种 CPU 各带完整引擎，无需 Rosetta；Windows ARM64 版需要 Windows 11，界面为原生 ARM64，引擎随包以 x64 兼容方式运行。

各架构安装包在对应原生云主机运行完整流程，Mac 通用包还在两种 CPU 主机分别验证。安装文件、平台证明与 SHA-256 必须对应，所有配置平台齐全后才公开发布。Mac 打包额外扫描全部 Mach-O 部署版本，防止依赖要求高于声明的 macOS 12。

Windows x64 云主机使用 Windows Server 2025，ARM64 使用 Windows 11 ARM；自动验收不能代替所有实体设备和 Excel/WPS 打印人工检查。macOS 临时签名、未公证；Windows 未发行签名。

## 代码结构

- `native/`：Rust GPUI 原生工作台及多架构安装配置。
- `backend/`：随包本地 Python 服务，负责 SQLite、Excel 和 OR-Tools CP-SAT，通过标准输入输出通信，不开放网络端口。
- `scripts/`：构建、完整流程验收、安装与发布门禁。
- `docs/`：设计、发布流程及历史资料。
- `src/`、`electron/`：历史 Electron 实现与浏览器原型，非当前交付入口，见[历史说明](docs/legacy-electron.md)。

## 开发与验收

需要 Rust stable；macOS 需要 Xcode/Metal Toolchain，Windows 需要 Visual Studio C++ Build Tools 与 Windows SDK。构建随包服务需要 Python 3.13，脚本需要 Node.js 22。

```sh
python3 -m venv backend/.venv
# Windows 使用 backend/.venv/Scripts/python.exe
backend/.venv/bin/python -m pip install -r backend/requirements-ci.txt
node scripts/native.mjs run
backend/.venv/bin/python -m unittest discover backend/tests
node scripts/native.mjs test
backend/.venv/bin/python scripts/test-release.py
```

`native/release.json` 是版本与交付目录的唯一配置。推送 main 或 PR 运行后端及各架构检查；推送匹配版本标签会在所有配置的最终安装包全部通过后自动发布。详细步骤见[发布流程](docs/publishing.md)。官网独立部署，通过公开发布清单发现完整新版本，无需手工同步下载链接。
