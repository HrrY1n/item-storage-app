# Itemory 浏览器测试

在项目根目录使用 Node.js 22.12 或更高版本、npm 和 Microsoft Edge。首次运行先执行 `npm ci`。所有验证只使用合成数据、本机服务和[项目隔离启动器](scripts/start-test-edge.mjs)。数据保护要求见 [AGENTS.md](AGENTS.md)。

## 快速验证

在一个终端启动 Vite，保持它运行。端口被占用时先确认已有服务，避免连错项目。

```sh
npm run dev -- --host=127.0.0.1 --port=5173 --strictPort
```

在另一个终端依次运行以下命令。启动成功后才能运行验证。验证失败或中断时也要执行最后一条停止命令。

```sh
npm run browser:start -- --port=9222
node scripts/verify.mjs
npm run browser:stop -- --port=9222
```

[基础回归](scripts/verify.mjs)在一次性浏览器上下文中验证新增、编辑、搜索、分类、删除、刷新和日历。需要更换开发端口时，`DEV_BASE` 只接受形如 `http://127.0.0.1:5173` 或 `http://localhost:5173` 的本机地址。运行结束后关闭上下文，保留原有测试配置和数据。截图默认写到 `.tmp/browser-verification/`。

## macOS 与 Windows

- macOS 自动查找 `/Applications` 和当前用户的 `~/Applications` 下的 `Microsoft Edge.app`。Windows 优先查找两个 Program Files 目录，再查找 PATH 中的 `msedge.exe`。在 PowerShell 中可用 `Set-Location -LiteralPath 'D:\Codex\Markitem App'` 进入项目。
- 非标准安装可通过 `EDGE_PATH` 或优先级更高的 `--edge` 指定可执行文件。含空格的路径要作为一个参数传递，例如 `npm run browser:start -- --port=9222 --edge="/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"`。
- 每个端口只使用本项目的 `.tmp/edge-test-profile-<端口>/`。启动器显式传入 `--user-data-dir`，关闭同步、扩展、首次运行、默认浏览器检查和启动导入。不要登录、导入数据、复用日常浏览器目录或直接启动 Edge。
- [停止脚本](scripts/stop-test-edge.mjs)只处理本项目对应端口的 PID 记录。端口占用、记录和进程不符时，先核对原会话或另选端口。禁止按进程名批量结束浏览器。不要清空 IndexedDB、同步队列或既有测试配置。

需要第二个会话时，以下脚本默认使用 9223。其他支持 `EDGE_TEST_PORT` 的脚本要把变量设成启动时使用的端口。基础回归也支持 `VERIFY_CDP` 指定本机 CDP 地址，例如 `http://127.0.0.1:9223`。仅更改启动命令中的端口不会改变其他脚本的默认值。

```sh
npm run browser:start -- --port=9223
node scripts/verify-reduced-motion.mjs
npm run browser:stop -- --port=9223
```

## 专项回归

下表中的命令在已启动的隔离 Edge 中运行，默认端口为 9222。开发服务使用本机 5173，预览服务使用 4173。需要预览时先执行 `npm run build`，再在独立终端运行以下命令。

```sh
npm run preview -- --host=127.0.0.1 --port=4173 --strictPort
```

| 命令 | 服务 | 核验内容 |
|---|---|---|
| `node scripts/verify-interactions.mjs` | 开发 | 触屏按住与取消、分类排序和筛选、长标签操作、键盘焦点、强制颜色、嵌套弹层和返回手势。二维码使用本地模拟图，检查预览布局，不调用系统分享 |
| `node scripts/verify-categories.mjs` | 开发和预览 | 旧分类补齐、物品归属与待同步记录、折叠、表单选择、离线分类封面 |
| `node scripts/verify-form-state.mjs` | 开发 | 草稿保护、备份预览过期、恢复回滚和短屏布局 |
| `node scripts/verify-recognition.mjs` | 开发 | [AI 辅助录入](docs/ai-recognition.md)的图片裁剪、模拟响应、取消与显式保存 |
| `node scripts/verify-design.mjs` | 开发 | 移动和桌面布局、主题、保修卡片、键盘与减少动效 |
| `node scripts/verify-list-state.mjs` | 开发 | 列表会话、筛选恢复与异常值回退 |
| `node scripts/verify-panel-transition.mjs` | 开发 | 详情与编辑转场、草稿保护和减弱动效 |
| `node scripts/verify-short-sheets.mjs` | 开发 | 短屏和键盘占用 |
| `npm run verify:icons` | 预览 | 图标选择、键盘焦点与全部内置图标离线解码 |
| `npm run verify:warranty` | 预览 | 按月保修、月末与闰年、日期确认和离线保存 |

[分类脚本](scripts/verify-categories.mjs)在一次性上下文中使用两个不同的本机地址。开发端写入旧版 6 个一级、15 个二级分类和三件合成物品，预览端验证首次安装和离线刷新。用 `DEV_BASE` 和 `PREVIEW_BASE` 指定服务地址，用 `VERIFY_OUTPUT` 更改默认输出目录 `.tmp/browser-verification/categories/`。AI 验证单独使用 `AI_VERIFY_CDP`、`AI_VERIFY_APP_URL` 和 `AI_VERIFY_OUTPUT`。测试截图和记录保留在本机 `.tmp/`。

[MotionLab](tools/motion-lab/README.md) 自行管理开发服务和隔离 Edge。运行它的场景或边界验证时无需预先启动浏览器。

## PWA 离线与更新

会更改版本、图片、构建产物或 Service Worker 行为的实验，先用 `git archive` 将已验证的提交导出到项目 `.tmp/` 内的独立测试目录。确认该提交包含要验证的修改，未提交的工作区改动不会自动带入。以下操作均在测试目录中进行，先执行 `npm ci` 和 `npm run build`。不要在日常源码或 `dist/` 上切换实验版本。

- [离线冷启动](scripts/verify-pwa-offline.mjs)运行 `npm run verify:pwa-offline`。脚本通过项目启动器管理会话，默认 CDP 端口 9333，本地服务端口 4290。每组场景使用独立子目录，重启时复用同一组配置，检查离线深链、服务器无响应和更新失败后的可用性。
- [版本切换](scripts/verify-pwa-update.mjs)使用 9223。脚本临时修改版本和图标，在同一地址切换两套构建，核对已加载的资源、表单期间延迟更新、离线提示和数据保留。运行期间不要编辑测试目录。

```sh
npm run browser:start -- --port=9223
npm run verify:pwa-update
npm run browser:stop -- --port=9223
```

## iPhone 离线与动效验收

使用合成资料，记录构建、机型、系统版本和入口。桌面模拟无法覆盖 iOS 的进程挂起、键盘和原生手势。

- 主屏 PWA 首次联网打开后，断网并彻底退出，再从主屏冷启动。核对离线深链、图标和原地更新。排查时检查 Service Worker 是否接管页面、Cache Storage 是否包含 `/` 对应的应用壳。此前部署环境会把 `/index.html` 以 307 重定向到 `/`，因此[预缓存配置](vite.config.ts)和导航回退都直接使用 `/`。
- 打开物品 A，在加载完成前返回并打开 B。A 返回后仍应显示 B，返回列表后应能正常滚动。
- 检查详情下拉与回弹、编辑往返、键盘遮挡、放弃草稿、嵌套弹层和日期确认。横竖屏、深浅色和减少动态效果下复查焦点、滚动和底栏选中项。
- 原生安装版沿用原应用标识，按 [iOS 工程说明](docs/ios-packaging.md)原位更新。保留本体、业务数据和未保存草稿。
