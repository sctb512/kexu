# 仓库与发布流程

- 应用源码：<https://github.com/sctb512/kexu>
- 官网源码：<https://github.com/sctb512/kexu-site>
- 官网：<https://sctb512.github.io/kexu-site/>

## 日常开发

向应用仓库 main 或 PR 推送会运行后端回归和发布门禁测试，随后在 macOS Apple Silicon、Windows x64 原生运行器编译、打包、安装并回放完整业务流程。两平台产物和诊断始终分别保存为 Actions artifacts。未通过不会自动发布，不能用旧平台文件替代。

官网为独立静态仓库，main 推送后校验页面、资源、下载逻辑并部署 GitHub Pages。官网无需跨仓库写入密钥，会从应用仓库公共 Releases API 查找同时具有两平台安装包、发布清单、校验值和验收附件的版本。优先正式版，无正式版时提供预览版。网络受限时保留站点构建时校验过的版本链接；不将单平台或上传未完成的版本作为最新版本。

## 发布新版本

1. 修改 `native/release.json` 的 label、tag、gitTag、fileVersion、bundleVersion、macSource、delivery，确保同一版本。
2. 在 `docs/releases/<gitTag>.md` 编写版本说明。提交到 main，等待双平台检查通过。
3. 创建并推送 `gitTag` 指定的标签，如 `v2.0.0-rc.5`。预览标签带连字符，正式标签如 `v2.0.0`。
4. `release.yml` 在各自原生主机重新构建、验收最终安装程序，汇总验收、核对 SHA-256，再创建草稿、上传完整附件、核对附件大小并公开。Windows 原生功能流程失败时不发布。
5. 发布脚本从无需登录的公开链接重新下载两个完整安装包，核对字节数和 SHA-256。访问官网检查两平台版本一致。发布不需要修改官网源码或手动上传云盘。

公开附件采用 `Kexu-<版本>-Windows-x64-Setup.exe`、`Kexu-<版本>-macOS-AppleSilicon.dmg` 等固定 ASCII 名称，避免 GitHub 改写中文文件名导致链接与校验清单不一致。本地交付目录仍使用中文名称。

## 本地已验收安装包发布

先运行 `node scripts/finalize-native-delivery.mjs`，再运行：

```sh
python3 scripts/publish-native-release.py --repo sctb512/kexu --dry-run
python3 scripts/publish-native-release.py --repo sctb512/kexu
```

默认同样要求原生 Windows 功能验收。仅明确注明平台限制的预览版可手动使用 `--allow-preview`；正式版不能使用此例外。首次 RC4 沿用此前已交付安装包，Windows 原生功能尚待验证，该限制同时写入版本说明与机器可读发布清单。后续自动化不使用此例外。

上传途中失败时版本保持草稿，不会被官网选中。脚本不会覆盖已发布版本；排查后应检查草稿状态，清理未公开草稿或使用新版本，避免替换用户已下载的安装包。

## 签名与权限

发布后还可以在 Actions 运行 `Verify published Kexu installers` 并填写已发布标签。该流程下载公开安装包、核对发布清单 SHA-256，在两平台原生运行器直接安装并执行完整业务流程；不重新构建程序，便于单独复核用户实际下载的文件。

目前 macOS 为临时签名、未公证，Windows 未发行签名。未来正式发行需接入开发者证书和公证；不能把构建通过写成签名通过。

Actions 发布使用该仓库短期 GITHUB_TOKEN 的 contents:write 权限；网站部署仅申请 pages:write 和 id-token:write。站点通过公共只读 API 发现新版本，因此无需配置长期跨仓库 Token。


## RC10 起的五平台发布

`native/release.json` 的 platforms 声明本次必须交付的全部架构，保留 Windows x64 和 macOS Apple Silicon 为最低基础要求。新增 macOS Intel、macOS Universal、Windows ARM64 后，发布门禁会检查五份文件各自的验收与 SHA，不能用原来的两份包代替。

原生构建使用 macos-15、macos-15-intel、windows-2025、windows-11-arm。Windows ARM64 界面通过 aarch64-pc-windows-msvc 构建，服务因 OR-Tools 未发布 Windows ARM64 wheel，使用 x64 Python/PyInstaller 服务，在 Windows 11 兼容层运行并实测。

通用 Mac 包用 lipo 合并两份界面，并保留 service-arm64 / service-x64 两套完整依赖。各架构启动时选择对应引擎。通用 DMG 必须在两台原生架构云主机各通过七个场景；其结果合并为 macos-universal-acceptance.json。

完整安装文件及平台级证明使用公开 ASCII 名称；本地中文文件名从配置生成。旧公开版本不覆写。

Mac 打包前及最终镜像验收时，scripts/mac-deployment.py 扫描全部 Mach-O 与 Python 扩展的最低系统版本，防止运行于新系统的构建静默带入高于 macOS 12 的 wheel。NumPy 明确选用 compatible-wheels 中兼容 macOS 12 的构建。RC8 为该检查修复前的未发布标签。
