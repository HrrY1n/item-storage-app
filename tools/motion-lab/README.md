# MotionLab

当前项目的动效验证工具，直接使用本项目依赖和隔离浏览器启动器，不需要其他实验副本。

## 在项目根目录验收

先安装项目依赖。浏览器验收支持 macOS 和 Windows，需要安装 [Microsoft Edge](../../BROWSER_TESTING.md) 并预留本机端口。入口会通过项目的 `browser:start` 和 `browser:stop` 管理浏览器，不要另外启动同端口的实例。省略 `--out` 时每次生成新的运行标识。

```powershell
node --test tools/motion-lab/test/*.test.mjs
node tools/motion-lab/verification/boundaries.mjs --port=9223
node tools/motion-lab/verification/motion-acceptance.mjs --scenario=all --repeat=1 --port=9222
```

`run.mjs` 提供 14 个核心场景。[验收入口](verification/motion-acceptance.mjs)还会验证新增表单入场、延迟查询和横屏详情，共 17 个场景。`run-all.cmd` 和 `run-scenario.cmd` 使用同一入口。退出码 0 表示通过，1 表示失败，2 表示证据不足。已有结果不会被覆盖。

[布局反向验证](test/layout-validation.mjs)可以用 `node tools/motion-lab/test/layout-validation.mjs` 单独运行。它故意令对侧卡片偏移，必须观察到目标场景失败，反向验证本身才会通过。

要逐轮检查中间帧，分别执行三次命令并使用不同运行标识。`--repeat=3` 会为每轮创建独立上下文，关键帧复演集中在首轮。用 `--scenario=icon-picker-open,icon-picker-close,icon-picker-select` 可定向复测。

结果位于项目根目录的 `.tmp/motion-lab/<runId>/`。查看 `manifest.json` 中的各轮状态、检查项、上下文清理、指纹及文件校验值。默认还会生成 `report.html`。`open-report.cmd` 打开最近一次实际生成的报告，`--no-report` 不更新该指针。`baselines/*.json` 是固定历史对照。只有显式指定 `--save-baseline` 才会在 `.tmp/motion-lab/candidates/` 新建候选。

`source.appFingerprint` 来自应用源文件。`source.toolFingerprint` 覆盖核心入口、`src` 中的工具模块和[共用进程检查](../../scripts/browser-process.mjs)。`source.acceptanceFingerprint` 是扩展入口原始字节的 SHA-256，须与同目录 [.gitattributes](verification/.gitattributes) 一起维护。改动验收脚本后应重新运行验证，历史报告保留原指纹。

## 边界验证

[边界入口](verification/boundaries.mjs) 独立输出 `boundaries.json`，包含逐项证据、文件指纹、异常和清理结果。使用真实组件的[测试页](test/fixtures/sheet.html)只在 Vite 测试环境加载。每个用例使用新的临时上下文。

| 场景 | 核验内容 |
|---|---|
| 查询中关闭详情 | 在 A 等待时退出并打开 B，核实 A 真实返回，观察 B 的路由、物品名 h2 和专属备注 |
| 面板生命周期 | 第一或第二帧卸载，第三帧提交，减弱动效立即显示，退出暂停、恢复、取消、无关动画与中断重开 |
| 视口和手势 | 长内容内滚、窄屏、横屏、可用高度变化、输入焦点、草稿、斜向触摸及已启动拖动的 pointercancel |

touchcancel、长拉、回弹和快甩由 `panel-swipe-dismiss` 负责。嵌套弹层、编辑期间取消和返回列表的检查还见 [交互回归](../../scripts/verify-interactions.mjs) 与 [转场回归](../../scripts/verify-panel-transition.mjs)。模拟视口无法替代 iPhone 实机键盘或 Safari 工具栏检查。

## 当前动效合同

时长依据 [样式](../../src/index.css)，通过页面实际动画、事件和逐帧几何验证。声明不符会失败。旧录屏和历史基线未更新。

| 目标 | 验收依据 |
|---|---|
| 底栏 | 指示器平移 280 ms。页面由原 180 ms 横移改为 `content-in` 160 ms 淡入，验证页面不横移。快速改向需观察到打断与第二段结束 |
| 成本卡片 | 展开 220 ms，收起 180 ms。按瀑布流列和物品 ID 跟踪，邻列两张卡静止，同列下一张卡的位移逐帧匹配明细高度 |
| 图标库 | 先展开封面来源，再点图标库。面板和遮罩入场分别为 280、180 ms，退出均为 260 ms。核实焦点、搜索结果、预览和草稿 |
| 详情与新增 | 竖屏入场 360 ms、退出 280 ms，横屏入场 400 ms。拖动从实际把手发起，原始文件的 `record.gestures` 保存实际触点和面板状态 |
| 图片 | 等待可见的懒加载资源，节点被替换后重新检查当前集合。加载失败、稳定资源解码失败和超时分别报告 |

需要独立基线时设置 `MOTIONLAB_APP_ROOT`；工具入口和采样源码仍使用本目录。浏览器只使用目标项目 `.tmp/edge-test-profile-<port>`，通过 `npm run browser:start/stop` 启停并校验进程身份。勿使用日常登录的浏览器配置。
