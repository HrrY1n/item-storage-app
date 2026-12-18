// 详情 ⇄ 编辑转场专项回归：连续性、终态、草稿保护、快速往返、滚动、减少动效、视觉层级。
// 需要 Vite dev 服务器（DEV_BASE，默认 127.0.0.1:5173）与项目隔离 Edge（EDGE_TEST_PORT，默认 9222）。
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

const CDP = `http://127.0.0.1:${process.env.EDGE_TEST_PORT ?? '9222'}`
const BASE = process.env.DEV_BASE ?? 'http://127.0.0.1:5173'
const OUT = process.env.VERIFY_OUTPUT ?? '.tmp/panel-transition-verification'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const errors = []
const results = []

class Session {
  id = 0
  pending = new Map()
  constructor(ws) {
    this.ws = ws
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails)
      this.pending.get(message.id)?.(message)
      this.pending.delete(message.id)
    })
  }
  async send(method, params = {}) {
    const id = ++this.id
    const reply = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`${method} timed out`)), 20000)
      this.pending.set(id, message => { clearTimeout(timeout); resolve(message) })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
    if (reply.error) throw new Error(JSON.stringify(reply.error))
    return reply.result
  }
  async ev(expression) {
    const reply = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (reply.exceptionDetails) throw new Error(JSON.stringify(reply.exceptionDetails))
    return reply.result.value
  }
  async until(expression) {
    for (let i = 0; i < 80; i++) {
      if (await this.ev(expression)) return
      await sleep(100)
    }
    throw new Error(`Timed out waiting for ${expression}`)
  }
  async click(selector, text) {
    const point = await this.ev(`(() => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(element => ${text === undefined ? 'true' : `element.textContent.includes(${JSON.stringify(text)})`});
      if (!element) throw new Error('Missing click target: ' + ${JSON.stringify(selector)});
      element.scrollIntoView({block:'center'});
      const r = element.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`)
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    const path = `${OUT}/${name}.png`
    await writeFile(path, Buffer.from(data, 'base64'))
    return path
  }
  async touchStart(selector, text) {
    return this.ev(`(() => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(element => ${text === undefined ? 'true' : `element.textContent.includes(${JSON.stringify(text)})`});
      if (!element) throw new Error('Missing touch target: ' + ${JSON.stringify(selector)});
      const r = element.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`).then(point => this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, ...point }] }).then(() => point))
  }
  async touchMove(point, distance, duration = 300) {
    for (let i = 1; i <= 6; i++) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: point.x, y: point.y + distance * i / 6 }] })
      await sleep(duration / 6)
    }
  }
  async touchEnd(cancel = false) {
    await this.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] })
  }
  async check(name, expression) {
    assert.equal(await this.ev(expression), true, name)
    results.push(name)
    console.log(`PASS ${name}`)
  }
}

async function connect(url) {
  const ws = new WebSocket(url)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  return new Session(ws)
}

await mkdir(OUT, { recursive: true })
const version = await (await fetch(`${CDP}/json/version`)).json()
const browser = await connect(version.webSocketDebuggerUrl)
const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true })
try {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId })
  const target = (await (await fetch(`${CDP}/json/list`)).json()).find(t => t.id === targetId)
  const page = await connect(target.webSocketDebuggerUrl)
  await page.send('Page.enable')
  await page.send('Runtime.enable')
  // 转场采样器：记录任意时刻「可见的内容树数量/是否出现可见占位」、动画事件与面板 transform 过渡。
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__transition = { visiblePlaceholders: 0, visibleContents: [], samples: 0, panelRises: 0 };
    (() => {
      const t = window.__transition;
      const sample = () => {
        const contents = [...document.querySelectorAll('.item-panel-content')];
        const visible = contents.filter(node => !node.hidden && node.getClientRects().length > 0);
        t.visibleContents.push(visible.length);
        for (const node of visible) if ((node.textContent || '').includes('正在载入')) t.visiblePlaceholders++;
        t.samples++;
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      document.addEventListener('transitionstart', event => {
        if (event.target.classList?.contains('modal-sheet-panel') && event.propertyName === 'transform') {
          const matrix = new DOMMatrixReadOnly(getComputedStyle(event.target).transform);
          // 初始入场是从视口外上滑；编辑退出后再出现的上滑属于回归。
          if (matrix.m42 > 0) t.panelRises++;
        }
      }, true);
    })();
  ` })
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await page.send('Page.navigate', { url: `${BASE}/items` })
  await page.until(`!!document.querySelector('input[aria-label="搜索物品"]')`)
  // 合成数据：信息齐全且内容足够长（可滚动详情）
  await page.ev(`(async () => {
    const { db } = await import('/src/db/db.ts');
    const { itemRepository } = await import('/src/db/repositories/itemRepository.ts');
    const categories = await db.categories.toArray();
    const category = categories.find(c => c.parentId && c.deletedAt === null);
    window.fixtureId = (await itemRepository.create({
      name:'转场回归样品', categoryId:category.id, iconAssetId:'preset-other',
      note:'用于验证详情与编辑转场的合成数据备注。'.repeat(6), tagIds:[], status:'owned',
      purchaseDate:'2026-01-15', purchasePriceCents:19900, additionalCostCents:1200,
      purchasePlatform:'taobao', warrantyExpiresAt:'2027-01-15',
      disposedAt:null, disposalMethod:null, salePriceCents:null, disposalNote:null
    })).id;
  })()`)
  const fixtureId = await page.ev('window.fixtureId')

  const card = `a[href="/items/${fixtureId}"]`
  const record = '[data-item-detail]'
  const panel = '[data-sheet="detail"] .modal-sheet-panel'
  const grip = '[data-sheet="detail"] [data-sheet-grip]'
  const input = 'input[aria-label="物品名称"]'
  const add = 'nav a[href="/items/new"]'
  const backdrop = '[data-sheet="detail"] .modal-sheet-backdrop'
  const trajectories = []
  // Portrait detail and creation share a 7.5dvh inset. These independent y/H
  // samples are calculated from the CSS contract, never from the observed trace.
  // Entry 360ms cubic-bezier(.275,.8,.3,1), exit 280ms cubic-bezier(.225,.2,.25,1).
  const entry = [[0, 1], [25, 0.8118], [60, 0.5602], [100, 0.3414], [155, 0.1837], [240, 0.0978], [350, 0.0751], [360, 0.075]]
  const exit = [[0, 0.075], [33, 0.2412], [67, 0.4925], [117, 0.7611], [150, 0.8657], [200, 0.9565], [267, 0.999], [280, 1]]
  async function tracePanel(scene, action, state, reference) {
    // 在真实的 CSS transition 上定位时间，以便 CI 帧率变化时仍测量同一段行程。
    const trace = await page.ev(`new Promise((resolve, reject) => {
      const card = document.querySelector(${JSON.stringify(card)});
      const original = card.getBoundingClientRect(), scroll = window.scrollY;
      const onRun = event => {
        const sheet = event.target;
        if (!sheet.matches(${JSON.stringify(panel)}) || event.propertyName !== 'transform' ||
          sheet.parentElement.dataset.state !== ${JSON.stringify(state)}) return;
        document.removeEventListener('transitionrun', onRun, true);
        clearTimeout(timeout);
        try {
          const motion = sheet.getAnimations().find(a => a.transitionProperty === 'transform');
          motion.pause();
          const samples = ${JSON.stringify(reference)}.map(([ms]) => {
            motion.currentTime = ms;
            const top = sheet.getBoundingClientRect().top / innerHeight;
            const background = card.getBoundingClientRect();
            return { ms, top, backgroundStable: card.isConnected && scroll === window.scrollY &&
              Math.abs(original.x - background.x) < 1 && Math.abs(original.y - background.y) < 1 };
          });
          const duration = motion.effect.getTiming().duration;
          motion.play();
          resolve({samples, duration});
        } catch (error) { reject(error); }
      };
      const timeout = setTimeout(() => {
        document.removeEventListener('transitionrun', onRun, true);
        reject(new Error('没有捕获到面板 transform 过渡'));
      }, 3500);
      document.addEventListener('transitionrun', onRun, true);
      document.querySelector(${JSON.stringify(action)}).click();
    })`)
    assert.equal(trace.duration, state === 'open' ? 360 : 280, scene + ' 时长')
    for (const [i, sample] of trace.samples.entries()) {
      assert.ok(Math.abs(sample.top - reference[i][1]) < .06,
        `${scene} ${sample.ms}ms: y/H=${sample.top.toFixed(3)}，参考 ${reference[i][1]}`)
      assert.ok(sample.backgroundStable, scene + ' 背景物品卡片移动')
    }
    trajectories.push({ scene, ...trace })
    results.push(scene)
    console.log(`PASS ${scene} ${trace.duration}ms，背景稳定`)
  }
  const edit = async () => {
    await page.ev(`[...document.querySelectorAll('[data-item-detail] button')].find(button => button.textContent === '编辑物品').click()`)
    await page.until(`location.search === '?edit=1' && !!document.querySelector('${input}')`)
  }
  const closeEditor = async () => {
    await page.ev(`document.querySelector('[data-item-detail] header button[aria-label="取消编辑"]').click()`)
    await page.until(`!location.search && !document.querySelector('${input}')`)
  }
  const open = async () => {
    await page.until(`!!document.querySelector('${card}')`)
    await page.ev(`window.card = document.querySelector('${card}'); window.card.focus(); window.card.click()`)
    await page.until(`!!document.querySelector('[data-item-detail][data-editing="false"]') && !!document.querySelector('[data-sheet="detail"][data-state="open"]')`)
    await page.until(`document.querySelector('${panel}').getAnimations().length === 0 &&
      Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('${panel}')).transform).m42) < 1`)
    await page.ev(`window.sheetNode = document.querySelector('${panel}'); window.recordNode = document.querySelector('${record}'); window.__transition.visiblePlaceholders = 0; window.__transition.visibleContents = [];`)
  }
  const drag = async (distance, cancel = false) => {
    const point = await page.touchStart(grip)
    await page.touchMove(point, distance)
    await page.touchEnd(cancel)
  }
  await page.until(`!!document.querySelector('${card}')`)
  for (const [label, link] of [['物品详情', card], ['新增物品', add]]) {
    await tracePanel(label + '从底部进入', link, 'open', entry)
    await page.until(`!!document.querySelector('dialog[aria-label="${label}"]') &&
      Math.abs(document.querySelector('${panel}').getBoundingClientRect().top / innerHeight - .075) < .002 &&
      document.querySelector('${panel}').getAnimations().length === 0`)
    await tracePanel(label + '退出到列表', backdrop, 'closing', exit)
    await page.until(`!document.querySelector('dialog[open]') && location.pathname === '/items' && document.body.style.overflow === ''`)
  }
  await open()
  await page.ev(`window.sheetNode.scrollTop = 150; window.startScroll = window.sheetNode.scrollTop; window.backgroundScroll = window.scrollY;`)
  await edit()
  await page.check('编辑沿用同一张物品面板与原有滚动位置', `window.recordNode === document.querySelector('${record}') && window.sheetNode === document.querySelector('${panel}') && Math.abs(window.sheetNode.scrollTop - window.startScroll) < 2 && window.startScroll > 0 && window.scrollY === window.backgroundScroll`)
  await page.check('编辑后键盘焦点留在面板内', `window.sheetNode.contains(document.activeElement)`)
  await closeEditor()
  await page.check('退出编辑保留同一节点、滚动与可操作焦点', `window.recordNode === document.querySelector('${record}') && Math.abs(window.sheetNode.scrollTop - window.startScroll) < 2 && window.sheetNode.contains(document.activeElement)`)
  for (let i = 0; i < 4; i++) { await edit(); await closeEditor() }
  await page.check('反复切换只显示一份物品内容且没有可见加载占位', `window.__transition.visibleContents.length > 0 && window.__transition.visibleContents.every(n => n === 1) && window.__transition.visiblePlaceholders === 0 && document.querySelectorAll('dialog[open]').length === 1`)
  await page.ev('window.sheetNode.scrollTop = 0')
  await edit()
  const shortDrag = await page.touchStart(grip)
  await page.touchMove(shortDrag, 70, 420)
  await page.check('短下拉期间编辑内容跟随手指', `document.querySelector('[data-sheet="detail"]').dataset.dragging === 'true' && new DOMMatrixReadOnly(getComputedStyle(window.sheetNode).transform).m42 > 30`)
  await page.touchEnd()
  await page.until(`!window.sheetNode.closest('[data-sheet]').dataset.dragging &&
    !window.sheetNode.closest('[data-sheet]').dataset.rebounding &&
    Math.abs(new DOMMatrixReadOnly(getComputedStyle(window.sheetNode).transform).m42) < 1`)
  await page.check('短下拉回弹，维持原位编辑', `location.search === '?edit=1' && Math.abs(new DOMMatrixReadOnly(getComputedStyle(window.sheetNode).transform).m42) < 1`)
  await drag(80, true)
  await page.until(`!window.sheetNode.closest('[data-sheet]').dataset.dragging &&
    !window.sheetNode.closest('[data-sheet]').dataset.rebounding &&
    Math.abs(new DOMMatrixReadOnly(getComputedStyle(window.sheetNode).transform).m42) < 1`)
  await page.check('系统取消触摸同样回弹，不关闭面板', `location.search === '?edit=1' && !document.querySelector('[data-sheet="detail"]').dataset.dragging`)
  await page.ev(`const name = document.querySelector('${input}'); name.focus(); name.select()`)
  await page.send('Input.insertText', { text: '未提交的改名' })
  await page.ev('document.activeElement.blur(); window.sheetNode.scrollTop = 0')
  await drag(250)
  await page.until(`!!document.querySelector('dialog[aria-label="放弃此次修改？"]')`)
  await page.click('dialog[aria-label="放弃此次修改？"] button', '继续编辑')
  await page.until(`!document.querySelector('dialog[aria-label="放弃此次修改？"]')`)
  await page.check('长下拉触发草稿保护，继续编辑保留草稿', `document.querySelector('${input}').value === '未提交的改名' && window.sheetNode === document.querySelector('${panel}')`)
  await drag(250)
  await page.until(`!!document.querySelector('dialog[aria-label="放弃此次修改？"]')`)
  await page.click('dialog[aria-label="放弃此次修改？"] button', '放弃修改')
  await page.until(`!location.search && !document.querySelector('${input}')`)
  await page.check('确认放弃后回到同一详情', `window.recordNode === document.querySelector('${record}') && window.recordNode.textContent.includes('转场回归样品')`)
  await page.shot('read-after-discard')
  await page.ev('window.sheetNode.scrollTop = 0')
  await drag(260)
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.check('第二次下拉关闭详情、解锁背景并恢复卡片焦点', `location.pathname === '/items' && document.body.style.overflow === '' && document.activeElement === window.card`)

  await page.send('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] })
  await page.send('Emulation.setDeviceMetricsOverride', { width:360, height:740, deviceScaleFactor:1, mobile:true })
  await page.ev(`document.querySelector('${add}').click()`)
  await page.until(`!!document.querySelector('dialog[aria-label="新增物品"] input[aria-label="物品名称"]')`)
  await page.check('减少动态时新增直接就位', `document.querySelector('${panel}').getAnimations().length === 0 &&
    Math.abs(document.querySelector('${panel}').getBoundingClientRect().top / innerHeight - .075) < .002`)
  await page.ev(`document.querySelector('${backdrop}').click()`)
  await page.until(`!document.querySelector('dialog[open]') && location.pathname === '/items'`)
  await open()
  await edit()
  await page.check('小屏减少动效时原位编辑无面板位移动画', `window.recordNode === document.querySelector('${record}') && window.sheetNode.getAnimations().length === 0 && window.recordNode.scrollWidth <= window.sheetNode.clientWidth`)
  await page.ev(`document.querySelector('${input}').focus(); document.querySelector('${input}').select()`)
  await page.send('Input.insertText', { text:'已保存的样品' })
  await page.ev(`document.querySelector('button[aria-label="保存"]').click()`)
  await page.until(`document.querySelector('[data-item-detail][data-editing="false"] h2')?.textContent === '已保存的样品'`)
  await page.check('保存落在同一张详情，背景列表读到新名称', `window.sheetNode === document.querySelector('${panel}') && window.card.textContent.includes('已保存的样品')`)
  await page.send('Page.navigate', { url: BASE+'/items/'+fixtureId+'/edit' })
  await page.until(`document.querySelector('${input}')?.value === '已保存的样品'`)
  await page.check('旧版编辑深链可独立打开', `document.querySelectorAll('dialog[open]').length === 0 && location.pathname.endsWith('/edit')`)
  await page.shot('direct-edit')
  assert.equal(errors.length, 0, JSON.stringify(errors.slice(0,2)))
  console.log(`PASS ${results.length} panel-transition checks`)
  await writeFile(`${OUT}/results.json`, JSON.stringify({ results, trajectories, errors }, null, 2))
} finally {
  await browser.send('Target.disposeBrowserContext', { browserContextId })
  browser.ws.close()
}
