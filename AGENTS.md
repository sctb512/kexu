# 课序项目交付约定

用户要求后续每次软件交付同时提供同一版本的 Windows x64 安装程序（.exe）和 macOS Apple Silicon 安装镜像（.dmg）。不得只交付单个平台，或用旧平台安装包代替最新构建。

- 两个平台均须包含全部离线依赖，首次安装不内置学校数据。
- 版本与交付目录读取 native/release.json。
- 同时附带版本说明、平台各自的验收结果及文件 SHA-256。
- 使用 scripts/finalize-native-delivery.mjs 检查两个安装文件与验收记录对应，防止交付旧包。
- 分别如实说明 Windows 真机、兼容环境、macOS 实测及签名/公证状态，不把交叉编译或 Wine 安装测试称作 Windows 真机功能验收。
- 当前主产品是 native/ 下的 Rust GPUI 工作台；旧 Electron 入口不是此次原生版本。
