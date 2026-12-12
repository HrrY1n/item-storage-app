/**
 * Phase 2E 附加花费（additionalCostCents）手动验证（开发工具，不参与应用构建）
 *
 * 流程：
 *   1. 表单的购买来源、单价、购买日期和附加花费顺序正确，附加花费有提示
 *   2. 实时预览：总投入 = 价格 + 附加花费；日均成本基于总投入
 *   3. 只有附加花费（无购买价格）也能算总投入与日均
 *   4. 详情页：购买价格 / 附加花费 / 总投入 / 平台·日期 / 持有天数 / 日均
 *   5. dirty：改附加花费后返回弹出「放弃此次修改？」
 *   6. 输入约束：负数与三位小数保留以便更正，并显示错误
 *
 * 前提：本机 vite preview 与项目隔离 Edge 启动器。
 */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { selectDate } from './date-picker.mjs'

const port = process.env.EDGE_TEST_PORT ?? '9222'
const CDP = `http://127.0.0.1:${port}`
const BASE = process.env.DEV_BASE ?? 'http://127.0.0.1:4173'
const OUT = '.tmp/browser-verification/additional-cost'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const results = []
function check(name, ok, detail = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

/* 与 domain/purchase.ts 相同的日历日算法（独立复算，交叉验证） */
function dayNumber(s) {
  const [y, m, d] = s.split('-').map(Number)
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000)
}
function todayStr() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
const DAYS = dayNumber(todayStr()) - dayNumber('2026-01-01') + 1
const fmt = (cents) =>
  `¥${(cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const EXPECT_TOTAL_1699 = fmt(169900)
const EXPECT_DAILY_1699 = fmt(169900 / DAYS)
const EXPECT_DAILY_299 = fmt(29900 / DAYS)

class Session {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg)
        this.pending.delete(msg.id)
      }
    })
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      this.ws.send(JSON.stringify({ id, method, params }))
    }).then((m) => {
      if (m.error) throw new Error(`${method}: ${JSON.stringify(m.error)}`)
      return m.result
    })
  }
  async ev(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (r.exceptionDetails) throw new Error(`eval failed: ${expression.slice(0, 80)}`)
    return r.result?.value
  }
  async shot(name) {
    const s = await this.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(`${OUT}/${name}.png`, Buffer.from(s.data, 'base64'))
  }
  async nav(url, waitText = null) {
    await this.send('Page.navigate', { url })
    for (let i = 0; i < 30; i++) {
      await sleep(300)
      const len = await this.ev('document.body.innerText.length')
      if (
        len > 30 &&
        (!waitText || (await this.ev(`document.body.innerText.includes(${JSON.stringify(waitText)})`)))
      )
        return
    }
  }
  async clickText(selector, text) {
    return this.ev(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const el = els.find(e => e.textContent.replace(/\\s+/g, '').includes(${JSON.stringify(text.replace(/\s+/g, ''))}));
      if (!el) return 'not-found';
      el.click();
      return 'clicked';
    })()`)
  }
  /** 聚焦第 n 个（0-based）带指定 placeholder 的输入框 */
  async focusNth(ph, n) {
    return this.ev(`(() => {
      const el = [...document.querySelectorAll('input,textarea')].filter(i => (i.placeholder || '').includes(${JSON.stringify(ph)}))[${n}];
      if (!el) return 'not-found';
      el.focus();
      return 'ok';
    })()`)
  }
  async clearNthDecimal(n) {
    return this.ev(`(() => {
      const el = [...document.querySelectorAll('input[inputmode="decimal"]')][${n}];
      if (!el) return 'not-found';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); return el.value;
    })()`)
  }
  async decimals() {
    return this.ev(
      `[...document.querySelectorAll('input[inputmode="decimal"]')].map(i => i.value)`,
    )
  }
  async type(text) {
    await this.send('Input.insertText', { text })
  }
  has(text) {
    return this.ev(`document.body.innerText.replace(/\\s+/g, '').includes(${JSON.stringify(text.replace(/\s+/g, ''))})`)
  }
}

async function saveAndOpen(s, name) {
  assert.equal(await s.clickText('header button', '保存'), 'clicked')
  for (let i = 0; i < 50; i++) {
    if (await s.ev("location.pathname === '/items'") &&
        await s.clickText('main a[href^="/items/"]', name) === 'clicked') {
      for (let j = 0; j < 40; j++) {
        if (await s.ev(`document.querySelector('.detail-spec') &&
              [...document.querySelectorAll('h2')].some(h => h.textContent === ${JSON.stringify(name)})`)) {
          return s.ev(`(() => {
            const values = Object.fromEntries([...document.querySelectorAll('.detail-spec')]
              .map(row => [row.firstElementChild.textContent.trim(),row.children[1].textContent.trim()]))
            for (const row of document.querySelectorAll('.detail-metrics > div')) {
              values[row.lastElementChild.textContent.trim()] = row.firstElementChild.textContent.trim()
            }
            return values
          })()`)
        }
        await sleep(100)
      }
      break
    }
    await sleep(100)
  }
  throw new Error('保存后未能从列表打开对应的物品详情')
}

let browser
async function run() {
  assert.match(port, /^\d+$/)
  assert.match(BASE, /^http:\/\/127\.0\.0\.1:\d+$/)
  const record = JSON.parse(await readFile(`.tmp/edge-test-${port}.pid.json`, 'utf8'))
  assert.equal(record.port, Number(port))
  assert.equal(record.profile, resolve(`.tmp/edge-test-profile-${port}`))
  assert.ok(record.args.includes('--user-data-dir=' + record.profile) && record.args.includes('--disable-sync'))
  await mkdir(OUT, { recursive: true })

  const status = await fetch(BASE).then((r) => r.status).catch(() => 0)
  if (status !== 200) {
    console.error(`FATAL: ${BASE} 不可达（status=${status}）`)
    process.exit(3)
  }

  const version = await (await fetch(CDP + '/json/version')).json()
  assert.equal(new URL(version.webSocketDebuggerUrl).origin, 'ws://127.0.0.1:' + port)
  const browserSocket = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((ok, fail) => {
    browserSocket.addEventListener('open', ok, { once: true })
    browserSocket.addEventListener('error', fail, { once: true })
  })
  browser = new Session(browserSocket)
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true })
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId })
  const target = (await (await fetch(CDP + '/json/list')).json()).find(t => t.id === targetId)
  assert.equal(new URL(target.webSocketDebuggerUrl).origin, 'ws://127.0.0.1:' + port)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  const s = new Session(ws)

  await s.send('Page.enable')
  await s.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  })
  await s.send('Emulation.setFocusEmulationEnabled', { enabled: true })

  // 仅在本次创建的空白上下文中测试，不清除原有记录。
  await s.nav(`${BASE}/items/new`, '新增物品')
  await sleep(500)

  /* ---- 1. 表单结构与字段顺序 ---- */
  const order = await s.ev(`(() => {
    const t = document.body.innerText;
    const at = (s) => t.indexOf(s);
    return {
      date: at('购买日期'),
      price: at('单价'),
      additional: at('附加花费'),
      platform: at('购买来源'),
      hint: t.includes('配件 / 维修 / 升级'),
    };
  })()`)
  check(
    '1. 购买来源、单价、购买日期、附加花费依次显示',
    order.platform >= 0 && order.platform < order.price && order.price < order.date && order.date < order.additional,
    JSON.stringify(order),
  )
  check('1b. 附加花费有配件、维修和升级提示', order.hint === true)

  /* ---- 2. 输入约束：保留无效输入供更正，并提示错误 ---- */
  await s.focusNth('0.00', 1)
  const step2 = []
  for (const ch of ['1', '2', '.', '9', '9', '9']) {
    await s.type(ch)
    await sleep(60)
    step2.push(await s.ev(`[...document.querySelectorAll('input[inputmode="decimal"]')][1].value`))
  }
  check('2a. 附加花费第三位小数保留并报错', step2[5] === '12.999' && await s.has('附加花费格式不正确'))
  await s.clearNthDecimal(1)
  await s.type('-12')
  check('2b. 负数保留并提示格式错误', (await s.decimals())[1] === '-12' && await s.has('附加花费格式不正确'))
  await s.clearNthDecimal(1)

  /* ---- 3. 实时预览（价格 + 附加花费） ---- */
  await s.ev('document.querySelector("input[aria-label=物品名称]").focus()')
  await s.type('MacBook Pro 14')
  await s.ev(`document.querySelector('button[aria-label="选择分类"]').click()`)
  await s.clickText('button', '数码与电子')
  await sleep(200)
  await s.clickText('button', '电脑设备')
  await s.ev(`document.querySelector('dialog[aria-label="分类"] header button').click()`)
  await sleep(400)
  await sleep(200)
  const dateSet = await selectDate(s, '购买日期', '2026-01-01')
  await s.focusNth('0.00', 0)
  await s.type('1499')
  await s.focusNth('0.00', 1)
  await s.type('200')
  await s.ev(`document.querySelector('button[aria-label="选择购买来源"]').click()`)
  await s.clickText('button', '京东')
  await s.ev(`document.querySelector('dialog[aria-label="购买来源"] header button').click()`)
  await sleep(400)
  await sleep(500)

  const previewOk =
    dateSet === '2026-01-01' &&
    (await s.has('总投入')) &&
    (await s.has(EXPECT_TOTAL_1699)) &&
    (await s.has(`已持有 ${DAYS} 天`)) &&
    (await s.has(`${EXPECT_DAILY_1699} / 天`))
  check(
    '3. 实时预览：总投入 ¥1,699.00 + 已持有天数 + 日均',
    previewOk,
    `期望 ${EXPECT_TOTAL_1699} / ${EXPECT_DAILY_1699}`,
  )
  await s.shot('01-form-preview')

  /* ---- 4. dirty：改附加花费后点顶部取消应拦截 ---- */
  const backClicked = await s.ev(`(() => {
    const b = document.querySelector('header button[aria-label="取消"]');
    if (!b) return 'not-found';
    b.click();
    return 'clicked';
  })()`)
  await sleep(400)
  check('4. 改过附加花费后返回弹出放弃确认', backClicked === 'clicked' && (await s.has('放弃此次修改？')))
  await s.clickText('button', '继续编辑')
  await sleep(300)

  /* ---- 5. 保存 → 详情页 ---- */
  const first = await saveAndOpen(s, 'MacBook Pro 14')
  const detailOk =
    first.购买单价 === '¥1,499.00' && first['附加花费（计入）'] === '¥200.00' &&
    first.总投入 === EXPECT_TOTAL_1699 && first.购买来源 === '京东' && first.购入时间 === '2026年1月1日' &&
    first.持有天数 === `${DAYS} 天` && first.日均成本 === EXPECT_DAILY_1699
  check('5. 详情页：购买价格 / 附加花费 / 总投入 / 平台·日期 / 天数 / 日均', detailOk)
  await s.shot('02-detail')

  /* ---- 6. 只有附加花费（无购买价格）也能算 ---- */
  await s.nav(`${BASE}/items/new`, '新增物品')
  await sleep(500)
  await s.ev('document.querySelector("input[aria-label=物品名称]").focus()')
  await s.type('AirPods 换电池')
  await s.ev(`document.querySelector('button[aria-label="选择分类"]').click()`)
  await s.clickText('button', '数码与电子')
  await sleep(200)
  await s.clickText('button', '音频设备')
  await s.ev(`document.querySelector('dialog[aria-label="分类"] header button').click()`)
  await sleep(400)
  await sleep(200)
  await selectDate(s, '购买日期', '2026-01-01')
  await s.focusNth('0.00', 1)
  await s.type('299')
  await sleep(500)
  const onlyAdditional =
    (await s.has('总投入')) &&
    (await s.has(fmt(29900))) &&
    (await s.has(`${EXPECT_DAILY_299} / 天`))
  check('6. 只有附加花费也能显示总投入与日均', onlyAdditional, `期望 ${fmt(29900)} / ${EXPECT_DAILY_299}`)
  await s.shot('03-only-additional')
  const second = await saveAndOpen(s, 'AirPods 换电池')
  const detail2 =
    !second.购买单价 && second['附加花费（计入）'] === '¥299.00' &&
    second.总投入 === fmt(29900) && second.日均成本 === EXPECT_DAILY_299
  check('6b. 详情页无购买价格时仍显示附加花费与日均', detail2)
  await s.shot('04-detail-only-additional')

  /* ---- 7. 无购买日期时只显示总投入，不显示日均 ---- */
  await s.nav(`${BASE}/items/new`, '新增物品')
  await sleep(500)
  await s.focusNth('0.00', 0)
  await s.type('500')
  await sleep(400)
  const noDate = (await s.has('总投入')) && (await s.has(fmt(50000))) && !(await s.has('/ 天'))
  check('7. 缺购买日期：只显示总投入，不显示日均', noDate)
  await s.shot('05-no-date')

  console.log(results.join('\n'))
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  ws.close()
  await browser.send('Target.disposeBrowserContext', { browserContextId })
  browser.ws.close()
  process.exit(failures === 0 ? 0 : 1)
}

run().catch((e) => {
  browser?.ws.close()
  if (results.length > 0) console.log(results.join('\n'))
  console.error('VERIFY SCRIPT ERROR:', e.message)
  process.exit(2)
})
