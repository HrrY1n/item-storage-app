# 文档与工作区目录

当前维护从这里进入。同步、备份和物品展示约定集中在架构说明中，具体行为由源码和测试验证。

## 当前文档

| 入口 | 用途 |
|---|---|
| [产品目标](product-goals.md) | 产品范围与长期边界 |
| [物品分类](categories.md) | 七个一级、49 个二级分类、旧数据更新与当前页面 |
| [架构与维护入口](architecture.md) | 分层、版本、数据与同步边界 |
| [工程规则](../AGENTS.md) | 数据保护与测试安全要求 |
| [浏览器测试](../BROWSER_TESTING.md) | macOS 和 Windows 隔离 Edge、专项回归、PWA 与 iPhone 真机验收 |
| [图标资源说明](../assets/item-icons/README.md) | 素材规范与来源 |
| [物品展示与财务约定](architecture.md#9-物品展示与财务约定) | 卡片与列表共用的金额、处置与缺失值规则 |
| [AI 识别说明](ai-recognition.md) | AI 辅助录入的接口边界、限制与验证方法 |
| [iOS 工程](../iOS-开始使用.md) | [构建与真机验收](ios-packaging.md) |
| [MotionLab](../tools/motion-lab/README.md) | 现行的动效验收入口与复测工具 |

## 本地文件

| 位置 | 内容与处理方式 |
|---|---|
| `.workbuddy/handoffs/` | 本机交接说明，保留原始快照 |
| `.workbuddy/backups/`、`.workbuddy/memory/` | 本机备份、用户记忆等需保留的资料 |
| `.tmp/icon-redraw/`、`.tmp/icon-library-v2/` | 本机图标原始素材和生成记录，如有则保留 |
| `.tmp/browser-verification/` | 本机浏览器脚本输出的临时截图及断言结果 |
| `.tmp/edge-test-profile-<port>/` | 隔离 Edge 的测试数据，通过项目脚本启停 |

本地备份和 `.tmp/` 不随 GitHub 同步。图标源文件、生成记录、用户资料和测试浏览器数据均需保留。业务数据须从实际使用的设备导出 ZIP。

`docs/screenshots/` 只保留现行文档使用的预览和采集记录。按[工程规则](../AGENTS.md)清理前，先核对引用、实际路径、重解析点和嵌套仓库，确认恢复来源。已跟踪的历史材料可按[旧说明的出处](architecture.md#10-旧说明的出处)追溯。
