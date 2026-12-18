# 浏览器测试隔离

项目的验证脚本只连接本机 CDP，不应该直接使用日常 Edge Profile。启动测试浏览器时使用：

```powershell
npm run browser:start -- --port=9222
node scripts/verify.mjs
npm run browser:stop -- --port=9222
```

需要同时运行第二个 CDP 会话时换端口，例如：

```powershell
npm run browser:start -- --port=9223
node scripts/verify-reduced-motion.mjs
npm run browser:stop -- --port=9223
```

`start-test-edge.mjs` 使用项目 `.tmp` 下的独立 Profile，并强制关闭同步、扩展、首次运行导入和组件更新。测试 Profile 不登录 Microsoft 账户，也不会读取 `%LOCALAPPDATA%\Microsoft\Edge\User Data`。

停止时只使用 `stop-test-edge.mjs` 记录的 PID。不要使用 `taskkill /IM msedge.exe`，因为那会杀掉用户正在使用的正常 Edge。

## 布局与交互回归

在项目的隔离 Edge 和本地 Vite 就绪后，可用 `node scripts/verify-panel-transition.mjs` 检查详情、编辑、草稿保护及减弱动效，用 `node scripts/verify-short-sheets.mjs` 检查短屏与键盘占用。通过 `VERIFY_OUTPUT` 为每次运行指定不同的项目 `.tmp/` 子目录。`EDGE_TEST_PORT` 和 `DEV_BASE` 分别指定项目测试端口和本机服务地址。

[MotionLab 的场景与边界验收](tools/motion-lab/README.md)自行管理独立的开发服务及项目测试浏览器。结果保留在本机 `.tmp/motion-lab/`，不随源码提交。

启动 `npm run dev -- --host=127.0.0.1`，再按上述方式启动测试 Edge，运行 `node scripts/verify-design.mjs`。脚本覆盖手机底栏、桌面侧栏与分栏、卡片跳转、点阵保修、逐卡展开/收起（44px 触控区域、Enter/空格键与独立状态）、组合筛选、重置、网格/列表、键盘分段控件、弹窗、深浅主题、减少动效和 375–1440px 的横向溢出检查。截图与断言结果写入 `.tmp/design-optimization/verified/`。

`verify.mjs` 和 `verify-design.mjs` 每次创建临时浏览器上下文，分别验证完整 CRUD 和演示数据界面；关闭连接后自动丢弃该上下文，不清空既有 Profile 的 IndexedDB、同步队列或缓存。

`node scripts/verify-form-state.mjs` 使用相同的 Vite :5173 / Edge :9222 入口，在一次性上下文中回归金额提交、转为持有、出售、同步关闭、备份预览过期与恢复回滚、原生导航、缺失物品、站内草稿确认和整页离开提示。API 全部拦截，不连接生产数据或调用模型；结果与截图写入 `.tmp/form-state-verification/`。

`verify-2c.mjs`、`verify-purchase.mjs`、`verify-additional-cost.mjs` 和 `verify-deploy.mjs` 的临时截图写入 `.tmp/browser-verification/` 下对应子目录。`docs/screenshots/` 保留 README 与正式验收文档使用的预览和证据。

`node scripts/verify-list-state.mjs`（2026-10-30 新增）在四个一次性上下文中回归列表会话状态：底栏切页返回/刷新恢复搜索词、排序、视图与状态 tab，重置筛选后的存储写回，损坏 JSON / 非法枚举 / 已删除分类的安全回退，新浏览器上下文不继承旧会话，以及详情面板往返与恢复机制的兼容。结果与截图写入 `.tmp/list-state-verification/`。

`node scripts/verify-recognition.mjs` 使用合成图片和拦截的 AI 响应，验证多选、继续添加、移除、数量限制、逐张裁剪与一次识别请求，以及取消和表单核对。可通过 `AI_VERIFY_CDP`、`AI_VERIFY_APP_URL` 和 `AI_VERIFY_OUTPUT` 指定隔离端口与输出目录；不调用真实模型。

过渡类断言通过 `until` / `poll` 等待终态，避免把 React 提交、退出过渡或折叠过程误判为回归。创建面板的入场与异步查询独立，查询未就绪时面板照常上滑，显示「正在载入表单」。动效专项见 [MotionLab](tools/motion-lab/README.md)。

## 物品分类与旧库补齐

先启动 `npm run dev -- --host=127.0.0.1` 和生产 preview。此用例需要未使用过的项目测试 Profile，例如另选一个空闲端口 `9234`；不删除或清空之前的测试 Profile：

```powershell
npm run browser:start -- --port=9234
$env:EDGE_TEST_PORT = '9234'
node scripts/verify-categories.mjs
npm run browser:stop -- --port=9234
```

脚本在隔离开发 origin 写入冻结的旧版 6+15 分类和三件验收物品，再由实际 Boot 完成增量升级；逐项检查旧 ID、物品归属、原 outbox、七个一级和 49 个二级、父子件数、直接归入大类的提示、折叠与跳转、表单保存、浅深色、短屏和桌面布局。独立生产 origin 检查全新安装和离线刷新。全程不清空数据库，截图与结果写入 `.tmp/browser-verification/categories/`。

## 图标库与离线资源

先完成生产构建并启动 preview，再连接项目隔离 Profile：

```powershell
npm run build
npm run preview -- --host=127.0.0.1 --port=4173 --strictPort
# 在另一终端运行；已有同端口测试 Edge 时可直接执行 verify:icons。
npm run browser:start -- --port=9222
npm run verify:icons
npm run browser:stop -- --port=9222
```

`scripts/verify-icon-library.mjs` 检查九类动态数量、移动三列分类/四列图标、全局搜索、滚动恢复、单击后仅更新待保存表单、最近使用/选中状态、键盘焦点、浅深色、桌面布局，以及全部注册 WebP 的离线解码、768×768 尺寸和透明角落。脚本复用隔离测试 Profile，保留已有数据和缓存。截图和结果写入 `.tmp/browser-verification/icon-library-v2/`。

## 按月保修与日期确认

先构建并在 :4173 启动生产 preview（同上）。验证可复用隔离 Profile，不清空 IndexedDB；第二个浏览器会话示例：

```powershell
npm run browser:start -- --port=9224
$env:EDGE_TEST_PORT = '9224'
npm run verify:warranty
npm run browser:stop -- --port=9224
```

`scripts/verify-warranty.mjs` 覆盖默认 12 个月、3/6/24 个月与自定义整月、闰年/月末、日期草稿取消和确认、禁止早于购买日、历史指定日期/空值兼容、无效月数阻止保存、未保存提示、心愿转持有、嵌套弹层 Escape、浅深色、375×568 短屏、桌面和离线保存刷新。截图与结果写入 `.tmp/browser-verification/warranty/`。测试只通过表单创建带验收前缀的物品并保留它们。[保修录入预览](README.md#保修录入)

iPhone 真机验证时，打开购买日期，依次改年、月、日，弹层应保持打开。取消保留旧值，点「确定」才更新表单。分别验证按月选择、清除/不适用和「转为持有」，再保存并重新打开物品。

## PWA 更新端到端测试（Build A → Build B）

验证 Service Worker 更新时，在同一个 origin 上先后提供两套生产构建。[更新验证脚本](scripts/verify-pwa-update.mjs)会临时修改版本和图标资源，先按下方工作目录规则准备独立测试副本，以下命令都在该副本执行。

```powershell
npm run browser:start -- --port=9223
npm run verify:pwa-update
npm run browser:stop -- --port=9223
```

它做了什么：

1. 临时把 `APP_VERSION` 改成 0.6.0 构建一次（Build A）、再改成 0.6.1 构建一次（Build B），分别落到本次专用的 `.tmp/icon-v2-pwa-swap-<时间>/a|b`
2. 起一个本地静态服务（含 SPA fallback，`sw.js` 用 `no-store`），通过指针文件切换当前生效的构建 —— **同一 origin 换内容**
3. 切换内容后**不做整页导航**（否则浏览器直接拉新 HTML，会绕过 Service Worker，测的就不是 SW 更新）
4. 用「已加载 bundle 的文件名 hash」判定当前页面跑的是哪一套，而不是靠页面文案
5. 覆盖：启动检查 / 节流 / 前台恢复自动升级 / IndexedDB 数据保留 / 表单期间绝不 reload / 浏览器返回的放弃确认 / 离开表单自动应用 / 设置页手动检查（最新 + 离线）

注意事项：

- 全程只用项目隔离 profile（`.tmp/edge-test-profile-*`），不碰日常 Edge
- 测试在启动器会话下另建一次性浏览器上下文，写入合成数据（`update-test-item`、`user-cat-test` 等），结束后丢弃该上下文；既有 profile 的 IndexedDB、outbox 和 SW 缓存保留，不会影响本次首次安装判定
- 脚本内含两次约 61 秒的节流等待，完整运行约 3 分钟
- iOS 挂起无法在无头浏览器中真实模拟：`visibilitychange` 是脚本派发的合成事件，真机仍需人工确认

图标库 2.0 的扩展在 `http://127.0.0.1:4190` 交换构建并改变相同 URL 的 `phone.webp` 内容，检查响应 SHA-256 和浏览器 40px 解码像素均被替换、旧 SVG 元数据原位升级、preset 去重、物品/分类/标签及待同步条目保留，以及在线更新请求返回 503 时不会提示“最新”。它在 `try/finally` 中恢复临时修改的源码和图片；测试产物与测试数据保留在隔离目录，不删除 Profile、IndexedDB 或缓存。

## iPhone 离线与动效验收

使用目标构建与隔离测试资料，记录提交、iPhone 型号、iOS 版本和入口（Safari 或主屏 PWA）。

- 首次联网安装并打开应用，开启飞行模式并关闭 Wi-Fi，彻底退出应用后从主屏冷启动，再验证离线深链和原地更新。排查冷启动时核对控制页面的 Service Worker 与 Cache Storage 中的 `/` App Shell。历史实测中 Cloudflare 将 `/index.html` 307 重定向到 `/`，现行预缓存入口与导航回落都使用 `/`。
- 验证应用内置图标更新时，核对已加载构建和对应 WebP 资源，再断网打开图标库。iOS 主屏安装图标属于另一入口，单独记录它的显示结果。
- 用两件合成物品检查慢加载。打开 A，在加载完成前返回并打开 B。A 的结果到达后仍应显示 B，返回列表后应能正常滚动。
- 用长短内容分别检查详情入场、下拉关闭和回弹、详情与编辑往返、键盘出现后的滚动、放弃草稿确认及嵌套弹层。切换系统「减弱动态效果」，复查焦点、关闭与滚动。
- 横竖屏切换、地址栏收起或展开后，复查面板边界和长内容滚动。连续切换底栏后，选中项应与最终页面一致。记录构建和设备上的实际结果，桌面模拟无法验证 iOS 键盘与系统手势。

历史结果限于当时的构建与设备。2026-10-09，`42c292b` 在实际使用的一台 iPhone 通过了飞行模式冷启动、联网无代理冷启动与保留安装的原地更新。

## 含空格的固定工作目录与离线测试

Windows PowerShell 请使用 Set-Location -LiteralPath 'D:\Codex\Markitem App'，再运行 npm 命令。Node 子进程使用参数数组和明确 cwd，不拼接项目路径到 shell 命令。

npm run verify:pwa-offline 现统一通过 scripts/start-test-edge.mjs 和 scripts/stop-test-edge.mjs 管理隔离 Edge，只停止本次记录的 PID，所有 Profile 位于项目 .tmp/。

会临时改变版本、图片、构建产物或 SW 行为的 PWA 测试，必须先用 git archive 从当前已验证树导出到项目 .tmp/ 内的独立测试副本，再在副本安装锁定依赖并构建、运行；不得在日常源码或 dist 上切换实验版本。保留合成测试证据，不清空既有业务库或 outbox。
