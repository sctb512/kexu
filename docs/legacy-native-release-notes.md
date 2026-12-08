# 原生迁移与历史发布记录

以下内容按当时状态保存，当前使用方式和交付平台以根 README、native/release.json 及公开版本验收为准。

# 课序原生工作台

Rust + GPUI 的真实桌面界面，无 Electron/WebView。当前沿用本地 Python 排课、SQLite 和 Excel 服务，通过标准输入输出通信，不开放网络端口。服务随应用打包；使用者不需要安装 Python。

## 使用路径

1. 准备数据：下载 Excel 模板、导入、在应用内直接修正并保存。
2. 自动排课：选择目标预设，按需展开详细规则；生成候选后采用。
3. 人工调整：点击或拖动课程，选择合法目标，查看影响后确认；支持撤销/恢复。
4. 确认后发布一次 Excel。之后的软件内调课和显示设置变更会更新绑定的同一文件。文件被占用或外部修改时保留原文件并提示处理。

默认无内置学校数据。演示通过 `npm run native:demo` 单独打开隔离资料目录，不污染正式学校。

## 开发与验证

安装 Rust stable，以及 `backend/requirements.txt` 中的依赖。

```sh
npm run native:check
npm run native:test
npm run native:dev
npm run native:demo
npm run native:build
npm run native:package
npm run native:e2e
```

`KEXU_NATIVE_DATA` 可指定隔离资料目录，`KEXU_PYTHON` 可指定开发服务解释器。正式打包优先加载随包服务，找不到服务才使用开发解释器。`--automation 文件.json` 用于在真实 GPUI 窗口中回放验收，验收数据应始终隔离。

Windows 构建和打包后端到端验证见 `.github/workflows/native.yml`。交叉编译检查不等于 Windows 实机验收。

macOS 应用包位于 `native/dist/课序原生-2.0-RC1.app`。当前采用开发构建和本地临时签名，尚未 Apple 公证；不是正式发布安装器。请以验收报告所列平台和验证范围为准。

本次属于原生界面迁移版：最终方案中的 Rust 工作簿引擎及 C++ 求解 worker 尚未替换现有 Python 服务。当前功能验收不等于最终架构迁移和双平台正式发行均已完成。


## 2026-11-30 离线安装包

在 `outputs/课序-GPUI-2.0-RC1-安装包/` 提供 macOS ARM64 `.dmg` 和 Windows x64 `Setup.exe`。两者都包含完整本地服务，无需安装 Python、Rust 或 Node.js。Windows 安装器为当前用户安装，添加开始菜单、桌面快捷方式及卸载入口，卸载保留安装目录外的学校资料。Windows 程序采用 GUI 子系统，启动不弹出控制台窗口。

重新生成安装器：

```sh
npm run native:installer:mac -- native/dist/课序原生-2.0-RC1.app
npm run native:installer:win
```

Windows 生成前需准备 `native/dist/windows` 完整程序目录及 NSIS 编译器，后者可通过 `NSISDIR` 指定。安装器脚本位于 `native/installer/windows.nsi`。当前发行签名、Apple 公证和真实 Windows 主机功能验收仍未完成；安装包完整性和软件最终功能验收是不同事项。

## 2026-12-04 顶部导航更新

顶部现为“课表 / 基础数据”两个页签，自动排课在右侧面板进行。首次使用三步引导只在页面中显示；保存数据后留在数据页，采用方案后回到课表。最新运行包：`native/dist/课序-导航更新.app`。6 组端到端验收及真实侧栏交互通过，记录见 `outputs/gpui-navigation-20261204/导航优化验收.md`。此前安装包不包含此项更新。


## 后续固定交付约定

从 2.0 RC2 起，每次交付均同时提供同版本的 Windows x64 `.exe` 安装程序和 macOS Apple Silicon `.dmg`，不只交付其中一个平台或旧版本占位。两个安装文件包含全部离线依赖，首启无学校数据，且与本次最新源码对应。附带版本说明、验收结果和 SHA-256 校验值。

版本、文件名与交付目录统一读取 `native/release.json`。平台实际验证范围必须分别说明；Windows 交叉编译或 Wine 验证不得写成 Windows 真机功能验收。发行签名与公证状态如实说明。

执行 `node scripts/finalize-native-delivery.mjs` 检查两个文件和验收记录是否齐全，再生成最终交付清单。

## RC3 图标修复

macOS 直接应用包与安装镜像都必须包含 kexu.icns 及 CFBundleIconFile；Windows 主程序嵌入编号 1 的组图标，供 GPUI 窗口与任务栏加载。安装器和快捷方式图标不能替代主程序资源。构建 Windows 原生程序时使用 native/build.rs 编译资源；安装器打包前自动运行 scripts/validate-native-icons.py 防止遗漏。

## RC4 课节联动与验收

填写年级课节数时，先等待所有非空行的年级和节数完整合法，再生成课前课间的可选位置。输入过程中的空值不再使已有安排误报失效，数字前后的空白按正常数字处理。可选位置取全校各年级上午、下午节数的并集。

首次手动录入按实际课节生成默认安排；缩减课节时只清理未改动的自动默认安排和空行。用户填写或修改过的备注始终保留，超出范围时显示具体原位置和“超出作息”，需换位置或删除后保存。该来源信息随编辑资料保存。

新增首次手动录入、临时清空节数、缩减作息、自定义备注保留的真实 GPUI 自动验收。当前同版本双平台安装包、逐平台验证边界和验收报告见 `native/release.json` 指定的交付目录。Windows 兼容环境缺少系统 ICU 组件，图形应用端到端检查未通过；不可将安装器和服务测试代替 Windows 真机验收。

## RC5 原生 Windows 与发布流程

Windows 原生主机构建使用 GPUI 自带的 Common Controls v6 应用清单；macOS 交叉构建时由 native/build.rs 补齐，防止 TaskDialogIndirect 入口无法加载。打包前同时检查图标、清单和高分屏声明。

导入和应用内编辑校验将只读 Excel 与原始文件句柄分离，并在成功及异常路径关闭工作簿，解决 Windows 临时文件删除失败。50 项后端回归在两平台执行。大规模调课验收等待当前一批目标校验返回，并在首门课确实无可换目标时继续选择其他课程，避免慢机器上请求反复失效；UI 同时显示目标检查状态。

双平台构建、验收、标签发布和官网衔接见 docs/publishing.md。官网只推荐完整且没有已确认启动故障的版本，公开附件使用 ASCII 文件名。macOS 打包保留内部相对链接，安装包验收拒绝指向应用外部的依赖。
