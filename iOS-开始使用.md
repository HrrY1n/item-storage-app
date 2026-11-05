# Markitem 的 iPhone / iPad 工程

这里是已准备好的 iOS **源码工程**，不是已经签名、可以直接安装的 App。它基于 GitHub 仓库 `065ad3d` 制作，尚未通过 Xcode 编译、签名或真机验收。

为 iOS 27 编译需要 macOS 26.6 或更高版本以及 Xcode 27；已经安装好符合要求的系统和 Xcode 时，无需重复安装。可以通过 `xcodebuild -version` 检查当前使用的 Xcode 版本。

已有物品数据请先从原网站导出 ZIP 备份，并保存到安全的位置。iOS App 和网站不共享本地数据；使用合成数据确认 App 的备份、恢复和同步功能正常后，再考虑导入真实数据。

进一步的构建方式、服务地址及真机验收事项见 [docs/ios-packaging.md](docs/ios-packaging.md)。
