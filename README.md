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

提供同一版本的 Windows x64 `.exe` 安装程序和 macOS Apple Silicon `.dmg`。安装包自带离线求解、Excel 与数据库服务，不需要用户安装 Python、Rust 或 Node.js。

当前为 2.0 RC4 预览版：macOS 安装包完整流程已测；Windows 安装与服务在兼容环境验证，图形功能仍待原生 Windows 主机验收。macOS 临时签名、未公证；Windows 未发行签名。请以各版本发布说明及验收附件为准。

## 代码结构

- `native/`：Rust GPUI 原生工作台及双平台安装配置。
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

`native/release.json` 是版本与交付目录的唯一配置。推送 main 或 PR 运行后端及双平台检查；推送匹配版本标签会在双平台最终安装包全部通过后自动发布。详细步骤见[发布流程](docs/publishing.md)。官网独立部署，通过公开发布清单发现完整新版本，无需手工同步下载链接。
