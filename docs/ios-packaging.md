# Itemory 的 iPhone / iPad 构建说明

主屏幕和应用内统一显示 Itemory。升级旧版时使用原来的签名团队和 Bundle Identifier，保持 Capacitor 的访问源不变，直接覆盖安装。不要卸载原应用。更名不改变本地数据库、同步服务、恢复码或备份格式。

## 环境

- macOS 和完整 Xcode（仅有 Xcode Command Line Tools 不够）。使用 iOS / iPadOS 27 SDK 的 Xcode 27 需要 macOS 26.6 或更新版本，具体组合以苹果的 Xcode 系统要求为准。
- Node.js 22.12 或更高版本（本次使用 24），以及 npm。
- 真机安装需要在 Xcode 中登录自己的 Apple 账户并设置签名 Team。免费个人团队的签名有到期限制，具体以苹果当前规则为准。
- 首次打开 Xcode 时需要联网解析 Swift Package 依赖。

参考：[Xcode 系统要求](https://developer.apple.com/xcode/system-requirements/)；[苹果个人团队说明](https://developer.apple.com/help/account/basics/about-your-developer-account/)。

## 重新生成资源并打开工程

在项目根目录执行：

```sh
npm ci
npm run build:ios
open ios/App/App.xcodeproj
```

在 Xcode 中选中 **App → Signing & Capabilities**，选择自己的 Team。若 `io.github.hrry1n.markitem` 与已有标识冲突，在首次安装之前改为自己唯一的 Bundle Identifier。连接并解锁设备、按系统提示信任 Mac 和启用开发者模式后，选择该设备并运行。更改 Bundle Identifier 或 Capacitor 的 iOS scheme / hostname 可能产生新的应用或存储空间，因此首次真机验收后不要随意改变。

## 数据与同步

- 原网站和 iOS App 使用不同的本地存储。迁移前先从原网站「设置 → 导出备份」保存 ZIP；在测试数据上验证 iOS 的导出、恢复后，再考虑恢复真实备份。恢复会替换当前 App 的数据，请确认摘要。
- App 内的导出使用系统分享面板，可选择「存储到文件」。卸载 App 可能丢失 App 内数据，应定期把备份保存到 App 外部。
- App 内默认使用仓库文档中现有的 `https://item-storage-app.ciosg716.workers.dev` 作为同步 / AI 服务。只有用户主动配对 / 识别时才使用这些功能；恢复码不能更改服务地址。部署到其他服务时，可在构建前设置 `VITE_IOS_API_ORIGIN` 为不带路径的 HTTPS 源地址，然后重新运行 `npm run build:ios`。
- iOS 网络层使用 Capacitor 原生 HTTP，拒绝跳转到其他地址。取消请求会立即停止等待，但原生请求可能已经发出；同步依赖现有的去重与会话边界。上线前应在独立测试服务上验证同步与 AI，不能用真实恢复码做破坏性测试。
- iOS 安装版打包了网页资源，不使用网页 PWA 的在线更新流程；需要通过重新构建安装（或未来通过正式分发渠道）更新。

## 真机验收清单

用合成数据验证首次启动、断网启动、物品增删改查、旋转与安全区域、拍照 / 选图、ZIP 导出与恢复、更新安装后数据保留。使用隔离的测试 Worker 验证配对、推拉同步、离线重试和 AI；不要清空现有浏览器数据库、真实同步队列或生产数据库。通过后，再决定是否迁入真实数据。
