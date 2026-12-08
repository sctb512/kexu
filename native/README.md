# 课序原生工作台

当前交付入口为 Rust GPUI 工作台，无 Electron/WebView。随包 Python 服务通过标准输入输出负责排课、SQLite 和 Excel，不开放网络端口。

## 使用与交付

主导航仅“课表 / 基础数据”。导入后可直接修改任课和作息；规则按需设置；自动排课生成候选后由用户采用。点击或拖动课程可进行联动调整，确认、撤销、恢复均受硬规则约束。首次发布 Excel 后继续更新同一份文件。

首次启动没有学校数据。演示使用 `--demo` 的隔离资料目录；`KEXU_NATIVE_DATA` 可指定独立目录，不能用正式学校数据做自动测试。

版本和全部必需平台由 [release.json](release.json) 配置。当前为 Mac M 系列、Intel、通用镜像与 Windows x64、ARM64 安装程序。Mac 通用包内的 `service-arm64` / `service-x64` 由原生 CPU 自动选择；Windows ARM64 界面搭配随包 x64 排课服务，需要 Windows 11 ARM。

所有包包含离线依赖，并经过对应原生云主机的最终安装包验收。Mac 通用包需在两种 CPU 主机各通过一次。签名、公证和实体设备人工验证范围见对应版本说明，不能由交叉编译或 Wine 测试替代。

## 开发

安装后端依赖及 Rust、平台图形构建工具后使用：

```sh
node scripts/native.mjs run
node scripts/native.mjs test
backend/.venv/bin/python -m unittest discover backend/tests
backend/.venv/bin/python scripts/test-release.py
```

`KEXU_PYTHON` 仅用于开发服务定位。交付验收使用 `--require-bundled` 禁用开发解释器回退。

完整原生构建和打包步骤见 [.github/workflows/release.yml](../.github/workflows/release.yml)。四个原生目标先构建和验收，再组合并双机验证通用 Mac 镜像；`scripts/finalize-native-delivery.mjs` 检查全部配置包及散列，发布后再次匿名下载核验。已发布版本的重放流程见 `verify-published.yml`。

开发安装包脚本与历史演进记录移至 [历史记录](../docs/legacy-native-release-notes.md)，其中 RC1 等旧路径和旧状态不代表当前可下载版本。
