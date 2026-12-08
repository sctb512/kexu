# 课序 2.0 RC10 多平台交付与验收报告

日期：2026-12-08。五份完整离线安装包已经公开发布，全部对应同一版本。

## 下载与代码

- 官网：https://sctb512.github.io/kexu-site/
- 完整安装包、版本说明与证明：https://github.com/sctb512/kexu/releases/tag/v2.0.0-rc.10
- 应用仓库：https://github.com/sctb512/kexu
- 网站仓库：https://github.com/sctb512/kexu-site
- 本次构建、原生验收与发布全部通过：https://github.com/sctb512/kexu/actions/runs/47964575340
- 官网最新部署通过：https://github.com/sctb512/kexu-site/actions/runs/48079799458

## 平台与完整文件

| 平台 | 最低系统 / 实现 | 大小（MiB） | SHA-256 |
| --- | --- | --- | --- |
| [Mac M 系列](https://github.com/sctb512/kexu/releases/download/v2.0.0-rc.10/Kexu-2.0-RC10-macOS-AppleSilicon.dmg) | macOS 12 | 98.2 | 8be74b108a95c2a629e1aa380df16b8f095f605b55dd256704002682d7957a8e |
| [Mac Intel](https://github.com/sctb512/kexu/releases/download/v2.0.0-rc.10/Kexu-2.0-RC10-macOS-Intel.dmg) | macOS 12 | 114.2 | 752632d9e5f2e13216d448223945dc7c4d79d6ef1ebc42b856c61e47adf0384f |
| [Mac 通用版](https://github.com/sctb512/kexu/releases/download/v2.0.0-rc.10/Kexu-2.0-RC10-macOS-Universal.dmg) | macOS 12；包含两种 CPU 的界面和引擎，无需 Rosetta | 208.8 | f13208356e3d23511c78a5f9ab00a4f07c5eb6e197f039adcc371cd8b71e3bb5 |
| [Windows x64](https://github.com/sctb512/kexu/releases/download/v2.0.0-rc.10/Kexu-2.0-RC10-Windows-x64-Setup.exe) | Windows 10 | 44.9 | 965d0ff23133579c144dd1799c6cf0acfa8806a11d3d272be02cc52c282bd27b |
| [Windows ARM64](https://github.com/sctb512/kexu/releases/download/v2.0.0-rc.10/Kexu-2.0-RC10-Windows-arm64-Setup.exe) | Windows 11 ARM64；原生 ARM64 界面，随包 x64 引擎以系统兼容方式运行 | 43.9 | 2283ceadf47269a2bf6db74bec0238e7bf8f15cb38f331c46eca8f86b06fc511 |

文件由本地再次从公开下载地址完整取得，逐个核对长度与 SHA-256。发布工作流此前也进行匿名全文件下载校验。`scripts/finalize-native-delivery.mjs` 已检查五包与平台证明一致，生成本地交付清单。首次启动无学校数据，所有离线依赖随包交付。

## 验收范围

四种原生目标分别在 macOS ARM64、macOS Intel、Windows Server 2025 x64、Windows 11 ARM64 的 GitHub 云主机上构建与运行。Mac 通用包另外在两种 CPU 原生主机各运行一次。共 6 组 × 7 个场景 = **42 项真实 GPUI 窗口自动流程**，全部通过。

七个场景：手动录入与课节联动、真实 Excel 导入到排课调课和持续同步的完整流程、重启恢复、局部重排、自定义模板映射与样式保留、备份恢复、60 班大数据完整流程。大场景包含 60 班、213 位教师、1800 节和 353 个工作表，检查硬冲突为零。

| 运行组合 | 60 班完整场景秒数 | 七个场景 |
| --- | --- | --- |
| Mac M 系列 | 33.09 | 全部通过 |
| Mac Intel | 78.99 | 全部通过 |
| Mac 通用版 / arm64 | 17.69 | 全部通过 |
| Mac 通用版 / x64 | 41.44 | 全部通过 |
| Windows x64 | 40.54 | 全部通过 |
| Windows arm64 | 42.06 | 全部通过 |

上述时间包含加载、排课、采用、换课和 Excel 更新，不是首个可行方案的纯求解耗时。不同云主机负载也影响结果；不把整段场景耗时当作每所学校的性能承诺。Windows x64 首个可行方案约 9.70 秒，Windows ARM64 约 12.54 秒。

每个原生构建还通过 50 项后端测试和 5 项 Rust 数据模型测试；15 项发布与部署目标门禁测试、20 项官网下载测试通过。Windows x64 安装载荷校验 875 个文件，ARM64 校验 831 个文件；中文路径安装、应用图标、随包服务、图形程序、卸载及学校数据保留均通过。

Mac M 系列与 Intel 包分别扫描 341 个 Mach-O 部署记录，均未发现高于声明 macOS 12 的依赖。通用包在两种 CPU 上运行时也经过最终镜像检查。修复了随包 NumPy 可能静默使用 macOS 14 构建的问题。该检查不等同于在 macOS 12 实体设备上逐项人工验收。

## 官网精简

删除重复下载区、重复营销标题和仓库链接，保留产品说明、主下载、课表示意、三步流程及折叠安装说明。桌面页面约缩短 34%。主按钮按可用架构直接下载，Mac CPU 未知时使用通用包，Windows ARM64 选择专用包。其他平台在按钮附近展开，不跳到下方重复选择。

此前本地浏览器验证 1440px / 320px、两倍字号和深色模式通过；本次部署后的固定五条下载链接、版本与资源指纹另行核对。最终线上交互重测因浏览器连接超时未完成，不以源文件检查冒充新增浏览器点击验收。

## App 界面评审

完整方案见 [App Apple Design 评审](design/app-apple-design-review-20261208.md)。优先处理固定保存入口、主操作层级、可搜索对象选择和稳定调课检查器，随后完善规则预设选中态、数据分组、键盘与主题/字号适配。本次交付不声称已实现这些 UI 建议。

本机处于锁定状态，未完成新增原生截图、鼠标路径和读屏实测；评审基于当前源码、真实尺寸与色彩计算，并标明待验证项目。

## 发行边界

macOS 使用临时签名且未公证，Windows 未发行签名。Windows ARM64 的界面为 ARM64，求解服务目前为随包 x64 兼容运行，不能称作全栈原生 ARM64。云主机自动验收不能代替所有 Windows 10/11、macOS 12 实体设备与 Excel/WPS 打印预览的人工检查。

后续优先补充发行签名/公证、真实旧系统兼容性和辅助技术验收。RC8、RC9 保留为未公开交付的构建过程标签，正式可下载版本为 RC10。
