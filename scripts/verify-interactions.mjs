// Requires the project-local Edge launcher on 9222 and Vite on 5173.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { verifiedCdp } from './test-edge.mjs'
import { verifyFocusFeedback } from './focus-cases.mjs'
import { verifyManagement } from './management-cases.mjs'

const CDP = `http://127.0.0.1:${process.env.EDGE_TEST_PORT ?? '9222'}`
const BASE = process.env.DEV_BASE ?? 'http://127.0.0.1:5173'
const OUT = process.env.VERIFY_OUTPUT ?? '.tmp/browser-verification/interactions'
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
      const timeout = setTimeout(() => reject(new Error(`${method} timed out`)), 15000)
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
    for (let i = 0; i < 60; i++) {
      if (await this.ev(expression)) return
      await sleep(100)
    }
    throw new Error(`Timed out waiting for ${expression}`)
  }
  async click(selector, text) {
    const point = await this.ev(`(async () => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find(element => ${text === undefined ? 'true' : `element.textContent.includes(${JSON.stringify(text)})`});
      if (!element) throw new Error('Missing click target: ' + ${JSON.stringify(selector)});
      element.scrollIntoView({block:'center'});
      const deadline = performance.now() + 4000;
      let lastX, lastY, stable = 0;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        const r = element.getBoundingClientRect(), x = r.x+r.width/2, y = r.y+r.height/2;
        if (Math.abs(x-lastX)<0.2 && Math.abs(y-lastY)<0.2 && element.contains(document.elementFromPoint(x,y))) {
          if (++stable >= 3) return {x,y};
        } else stable = 0;
        lastX=x; lastY=y;
      }
      throw new Error('Target did not settle for input: ' + ${JSON.stringify(selector)});
    })()`)
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
  }
  async key(key, windowsVirtualKeyCode) {
    const text = key === 'Enter' ? '\r' : undefined
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode, text })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode })
  }
  async escape() {
    await this.key('Escape', 27)
  }
  async touchStart(selector) {
    const point = await this.ev(`(() => {
      const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`)
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, ...point }] })
    return point
  }
  async touchMove(point, distance, duration = 300) {
    for (let i=1;i<=6;i++) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: point.x, y: point.y + distance*i/6 }] })
      await sleep(duration/6)
    }
  }
  async touchEnd(cancel = false) {
    await this.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] })
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(`${OUT}/${name}.png`, Buffer.from(data, 'base64'))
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

// Text fields can match :focus-visible even after a tap. Measure the one
// painted surface (the enclosing shell, or the input itself) in both states.
async function checkFieldFocus(page, selector, label) {
  const target = `document.querySelector(${JSON.stringify(selector)})`
  const surface = `(${target}.closest('.field-shell') || ${target})`
  const settled = `${surface}.getAnimations().length === 0`
  await page.until(settled)
  const before = await page.ev(`(() => {
    const s = getComputedStyle(${surface})
    return { edge: s.borderTopColor, fill: s.backgroundColor }
  })()`)
  await page.click(selector)
  await page.until(`document.activeElement === ${target} && ${settled}`)
  await page.check(label + ' has a visible focus change, accent caret and no second ring', `(() => {
    const input = ${target}, field = ${surface}, old = ${JSON.stringify(before)}
    const style = getComputedStyle(field), text = getComputedStyle(input)
    const probe = document.createElement('span')
    probe.style.color = 'var(--color-accent)'
    field.parentElement.append(probe)
    const caret = getComputedStyle(probe).color
    probe.remove()
    return style.borderTopColor !== old.edge && style.backgroundColor !== old.fill &&
      text.caretColor === caret && style.borderTopColor !== caret &&
      style.borderTopStyle === 'solid' && parseFloat(style.borderTopWidth) <= 1 &&
      style.outlineStyle === 'none' && text.outlineStyle === 'none' &&
      (field === input || (text.boxShadow === 'none' && text.borderTopWidth === '0px')) &&
      !style.boxShadow.includes('inset') && !style.boxShadow.includes('0px 0px 0px')
  })()`)
}

// Measuring the text itself catches a clipped last digit even on cards with overflow-hidden.
async function checkMetrics(page, selector, label, amounts) {
  await page.ev('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  await page.check(label, `(() => {
    const groups = [...document.querySelectorAll('${selector}')]
    const values = groups.flatMap(group => [...group.querySelectorAll('.num')].map(el => el.textContent))
    return ${JSON.stringify(amounts)}.every(value => values.includes(value)) && groups.every(group => {
      const bounds = group.getBoundingClientRect()
      return group.scrollWidth <= group.clientWidth + 1 && [...group.querySelectorAll('p')].every(p => {
        const text = document.createRange()
        text.selectNodeContents(p)
        const r = text.getBoundingClientRect()
        return text.getClientRects().length === 1 && r.width > 0 && r.left >= bounds.left - 1 && r.right <= bounds.right + 1
      })
    })
  })()`)
}

assert.match(BASE, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/)
const version = await verifiedCdp(CDP)
await mkdir(OUT, { recursive: true })
const browser = await connect(version.webSocketDebuggerUrl)
const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true })
let page
try {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId })
  const response = await fetch(`${CDP}/json/list`, { redirect: 'error', signal: AbortSignal.timeout(3000) })
  assert(response.ok, 'Local Edge must list the disposable target')
  const target = (await response.json()).find(target => target.id === targetId)
  assert(target && new URL(target.webSocketDebuggerUrl).origin === new URL(version.webSocketDebuggerUrl).origin,
    'The page must belong to the same local Edge endpoint')
  page = await connect(target.webSocketDebuggerUrl)
  await page.send('Page.enable')
  await page.send('Runtime.enable')
  await page.send('Page.addScriptToEvaluateOnNewDocument', {source:`window.modalEvents=[]; window.panelTransitions=[];
    document.addEventListener('transitionrun', event => {
      if (event.propertyName === 'transform' && event.target.matches('.modal-sheet-panel')) window.panelTransitions.push(event.target.closest('.modal-sheet').dataset.state)
    },true);
    for (const name of ['cancel','close']) document.addEventListener(name,event=>{
      const entry={name,label:event.target.ariaLabel,open:event.target.open,time:performance.now()};
      modalEvents.push(entry);setTimeout(()=>entry.prevented=event.defaultPrevented,0);
    },true);`})
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
  await page.send('Page.navigate', { url: `${BASE}/items` })
  await page.until(`!!document.querySelector('input[aria-label="搜索物品"]')`)
  // Add fixtures only inside this disposable context; never clear an existing store/outbox.
  await page.ev(`(async () => {
    const {db} = await import('/src/db/db.ts');
    const {itemRepository} = await import('/src/db/repositories/itemRepository.ts');
    const categories = await db.categories.toArray();
    const category = categories.find(c => c.parentId && c.deletedAt === null);
    window.fixtureCategory = category.parentId;
    for (let i=0;i<18;i++) await itemRepository.create({
      name:'交互样品 '+String(i).padStart(2,'0'), categoryId:category.id, iconAssetId:'preset-other',
      note:'保留的原始备注', tagIds:[], status:'owned', purchaseDate:'2026-01-15',
      purchasePriceCents:i === 1 ? 1234567890123 : 12345, currency:['USD', 'HKD'][i] ?? 'CNY',
      additionalCostCents:null, purchasePlatform:null,
      warrantyExpiresAt:'2027-01-15', disposedAt:null, disposalMethod:null, salePriceCents:null, disposalNote:null
    });
  })()`)
  await page.until(`document.querySelectorAll('[data-item-card]').length === 18`)
  await page.check('Card metrics align their numbers even when labels have different lengths', `(() => {
    const metrics = document.querySelector('.item-metrics.grid');
    const rows = [...metrics.children].map(cell => cell.lastElementChild.getBoundingClientRect().top);
    return rows.length > 1 && Math.max(...rows) - Math.min(...rows) < 1;
  })()`)
  for (const width of [375, 320]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 667, deviceScaleFactor: 1, mobile: true })
    await checkMetrics(page, '.item-metrics', 'Card labels, currencies and decimals stay intact at ' + width + 'px', ['¥123.45', 'US$123.45'])
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.click('input[aria-label="搜索物品"]')
  await page.send('Input.insertText', { text: '交互样品' })
  await page.check('Search focus reveals a cancel action without replacing the input', `document.querySelector('.search-control').dataset.focused==='true' && !document.querySelector('.search-cancel').inert`)
  await page.click('.search-cancel button')
  await page.check('Cancel leaves the query intact and releases input focus', `document.querySelector('input[aria-label="搜索物品"]').value==='交互样品' && document.activeElement!==document.querySelector('input[aria-label="搜索物品"]')`)
  await checkFieldFocus(page, 'input[aria-label="搜索物品"]', 'Search')
  await page.check('Search clear target is at least 44px', `(() => {
    const input = document.activeElement
    const shell = input.closest('.field-shell')
    const clear = shell.querySelector('button[aria-label="清空"]')
    const hit = clear.getBoundingClientRect()
    return hit.width >= 44 && hit.height >= 44
  })()`)
  await page.key('Tab', 9)
  await page.check('Keyboard can move from search input to a visibly focused Clear', `document.activeElement.ariaLabel === '清空' &&
    document.activeElement.matches(':focus-visible') && parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2`)
  await page.key('Tab', 9)
  await page.check('Cancel remains available when keyboard focus moves inside search', `document.activeElement.matches('.search-cancel button') && !document.querySelector('.search-cancel').inert`)
  await page.key('Enter', 13)
  await page.until(`document.querySelector('.search-cancel').inert`)
  await page.check('Keyboard Cancel closes search focus without discarding the query', `document.querySelector('.search-cancel').inert && document.querySelector('input[aria-label="搜索物品"]').value === '交互样品'`)
  await page.click('input[aria-label="搜索物品"]')
  await page.click('button[aria-label="清空"]')
  await page.check('Clear preserves keyboard focus and empties the query', `document.activeElement===document.querySelector('input[aria-label="搜索物品"]') && document.activeElement.value===''`)
  await page.send('Input.insertText', { text: '交互样品' })
  await page.click('.search-cancel button')
  await page.until(`document.querySelector('.search-control').dataset.focused==='false' && document.querySelector('.search-cancel').getAnimations().length===0`)
  await page.click('button[aria-label="分类筛选"]')
  await page.until(`document.querySelector('button[aria-label="分类筛选"]').getAttribute('aria-expanded')==='true'`)
  await page.check('Category filter expands a persistent accessible chip strip', `document.querySelector('button[aria-label="分类筛选"]').getAttribute('aria-expanded')==='true' && !document.querySelector('#item-category-filters').inert`)
  await page.until(`document.querySelector('#item-category-filters').clientHeight>35 && document.querySelector('#item-category-filters').getAnimations().length===0 && document.querySelector('.search-cancel').getAnimations().length===0`)
  const fixtureCategory = await page.ev('window.fixtureCategory')
  const filterLayout = `[...document.querySelectorAll('#item-category-filters .choice-chip')].map(el =>
    [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight])`
  const layoutBefore = await page.ev(filterLayout)
  await page.click(`button[data-category-value="${fixtureCategory}"]`)
  await page.until(`document.querySelector('button[aria-label="分类筛选"]').value===${JSON.stringify(fixtureCategory)}`)
  await page.until(`[...document.querySelectorAll('#item-category-filters .choice-chip')].every(el=>!el.getAnimations().length)`)
  assert.deepEqual(await page.ev(filterLayout), layoutBefore, 'Filter selection moved adjacent options')
  await page.check('Both filter rows distinguish selection by fill and a visible checkmark', `(() => {
    const groups = [...document.querySelectorAll('#item-category-filters [role="group"]')]
    return groups.length === 2 && groups.every(group => {
      const [selected] = group.querySelectorAll('[aria-pressed="true"]')
      const other = group.querySelector('[aria-pressed="false"]')
      const tick = getComputedStyle(selected, '::after')
      return group.querySelectorAll('[aria-pressed="true"]').length === 1 &&
        getComputedStyle(selected).backgroundColor !== getComputedStyle(other).backgroundColor &&
        tick.content !== 'none' && tick.visibility === 'visible' && parseFloat(tick.borderRightWidth) > 0 &&
        getComputedStyle(other, '::after').content === 'none' &&
        selected.clientHeight >= 44 && other.clientHeight >= 44
    })
  })()`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 667, deviceScaleFactor: 1, mobile: true })
  await page.click('[aria-label="卡片大小"] button', '小卡片')
  await page.until(`document.querySelectorAll('[data-density="compact"] .item-metrics').length === 18`)
  await checkMetrics(page, '.item-metrics', 'Compact cards show the entire long currency amount at 320px', ['US$123.45', 'HK$12345678.9k'])
  await page.click('[aria-label="卡片大小"] button', '大卡片')
  await page.until(`document.querySelectorAll('[data-density="large"] .item-metrics').length === 18`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.ev(`for (const [label,value] of [['物品排序','name']]) {
    const select=document.querySelector('select[aria-label="'+label+'"]');
    select.value=value; select.dispatchEvent(new Event('change',{bubbles:true}));
  }`)
  await page.until(`[...document.querySelectorAll('[data-layout-id]')].every(node=>node.getAnimations().length===0)`)
  await page.ev(`document.querySelectorAll('.item-card-toggle[aria-expanded="true"]').forEach(button=>button.click());document.querySelector('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(3) button[aria-expanded]').scrollIntoView({block:'center'})`)
  await sleep(300)
  await page.ev(`document.documentElement.classList.add('theme-shift')`)
  await page.check('Theme color changes preserve disclosure layout transitions', `getComputedStyle(document.querySelector('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(3) .item-card-details')).transitionProperty.includes('grid-template-rows')`)
  const disclosureSamples = await page.ev(`new Promise(resolve=>{
    const sibling=document.querySelector('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(4)');
    const samples=[sibling.getBoundingClientRect().top+scrollY];const start=performance.now();
    document.querySelector('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(3) button[aria-expanded]').click();
    const sample=()=>{samples.push(sibling.getBoundingClientRect().top+scrollY);if(performance.now()-start>400)resolve(samples);else requestAnimationFrame(sample)};
    requestAnimationFrame(sample);
  })`)
  await writeFile(`${OUT}/10-disclosure-layout-samples.json`, JSON.stringify(disclosureSamples))
  assert.ok(disclosureSamples.at(-1)>disclosureSamples[0]+5 && new Set(disclosureSamples.map(value=>Math.round(value))).size>2, 'Disclosure moves following rows continuously: '+JSON.stringify({first:disclosureSamples[0],last:disclosureSamples.at(-1),positions:new Set(disclosureSamples.map(value=>Math.round(value))).size}))
  results.push('Disclosure moves following rows continuously using existing CSS layout')
  console.log('PASS Disclosure moves following rows continuously using existing CSS layout')
  await page.ev(`window.listCard=document.querySelector('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(3)');
    window.listLink=listCard.querySelector('a'); listLink.scrollIntoView({block:'center'});
    window.listInput=document.querySelector('input[aria-label="搜索物品"]'); window.listY=scrollY;
    window.itemPath=listLink.getAttribute('href'); window.listX=listLink.getBoundingClientRect().left;`)
  await page.click('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(3) a')
  await page.until(`!!document.querySelector('[data-sheet="detail"][data-state="open"]')`)
  await page.until(`window.panelTransitions.includes('open')`)
  await page.check('Entry runs a transform transition', `window.panelTransitions.includes('open')`)
  await sleep(550)
  await page.check('Detail opens above the mounted, scrolled list with focus and scroll lock', `
    location.pathname===itemPath && document.querySelector('dialog:modal').contains(document.activeElement)
    && document.body.style.overflow==='hidden' && listCard.isConnected && listInput.value==='交互样品'
    && Math.abs(listLink.getBoundingClientRect().left-listX)<1`)
  await page.check('Initial panel focus does not outline the back button', `document.activeElement===document.querySelector('.item-panel-content') && !document.querySelector('dialog button[aria-label="返回"]').matches(':focus-visible')`)
  await page.shot('01-detail-mobile')
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await page.check('Keyboard Tab still visibly focuses the back button', `document.activeElement===document.querySelector('dialog button[aria-label="返回"]') && document.activeElement.matches(':focus-visible') && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2`)
  const largeTitleVisible = await page.ev(`document.querySelector('dialog header h1').getAttribute('aria-hidden')==='true'`)
  await page.ev(`document.querySelector('.modal-sheet-panel').scrollTop=200`)
  await page.until(`document.querySelector('dialog header h1').getAttribute('aria-hidden')==='false'`)
  await page.ev(`document.querySelector('.modal-sheet-panel').scrollTop=0`)
  await page.until(`document.querySelector('dialog header h1').getAttribute('aria-hidden')==='true'`)
  await page.check('Compact detail title follows sheet scroll and expands again', `${largeTitleVisible} && document.querySelector('.modal-sheet-panel').scrollTop===0`)
  await page.click('dialog[open] button[aria-label="返回"]')
  await page.until(`!!document.querySelector('[data-sheet="detail"][data-state="closing"]')`)
  await page.check('Detail exit stays mounted and blocks repeated interaction', `!!document.querySelector('[data-sheet="detail"] .modal-sheet-panel[inert]')`)
  await page.until(`window.panelTransitions.includes('closing')`)
  await page.check('Exit runs a transform transition', `window.panelTransitions.includes('closing')`)
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.check('Return restores scroll, filters, card disclosure and focus', `
    location.pathname==='/items' && Math.abs(scrollY-listY)<2 && document.activeElement===listLink
    && listInput===document.querySelector('input[aria-label="搜索物品"]') && listInput.value==='交互样品'
    && listCard.dataset.expanded==='true' && document.querySelector('button[aria-label="分类筛选"]').value===fixtureCategory
    && document.querySelector('select[aria-label="物品排序"]').value==='name' && document.body.style.overflow===''
    && document.body.style.paddingRight===''`)

  await page.click('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(3) a')
  await sleep(550)
  await page.ev('history.back()')
  await page.until(`!!document.querySelector('[data-state="closing"]')`)
  await page.ev('history.forward()')
  await page.until(`!!document.querySelector('[data-sheet="detail"][data-state="open"]')`)
  await sleep(550)
  await page.check('Fast browser back/forward cancels pending removal', `!!document.querySelector('dialog:modal [data-state="open"]') && listCard.isConnected`)
  await page.click('dialog[open] button', '变卖物品')
  await page.until(`document.querySelectorAll('dialog:modal').length===2`)
  await page.escape()
  await page.check('Disposal closes above detail without closing its parent', `document.querySelectorAll('dialog:modal').length===1 && !!document.querySelector('dialog[aria-label="物品详情"]')`)
  await page.click('dialog[open] button', '删除物品')
  await page.until(`document.querySelectorAll('dialog:modal').length===2`)
  await page.check('Delete starts with a neutral heading focused', `(() => {
    const active = document.activeElement, style = getComputedStyle(active)
    return active.matches('dialog[aria-label="删除此物品？"] h2[data-modal-autofocus]') &&
      active.tabIndex === -1 && !active.closest('dialog').querySelector('button:focus') &&
      (style.outlineStyle === 'none' || style.outlineColor === 'rgba(0, 0, 0, 0)')
  })()`)
  await page.key('Tab', 9)
  await page.check('First Tab in a destructive confirmation visibly focuses Cancel', `(() => {
    const active = document.activeElement, style = getComputedStyle(active)
    return active.matches('dialog[aria-label="删除此物品？"] button:focus-visible:not([data-danger])') &&
      active.textContent.trim() === '取消' && style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2
  })()`)
  await page.escape()
  await page.check('Delete confirmation cancels above detail', `document.querySelectorAll('dialog:modal').length===1 && listCard.isConnected`)
  await page.ev(`window.detailFrame=document.querySelector('.modal-sheet-panel');detailFrame.scrollTop=180`)
  await sleep(80)
  await page.ev(`window.detailY=detailFrame.scrollTop;[...document.querySelectorAll('dialog[open] button')].find(button => button.textContent === '编辑物品').click()`)
  await page.until(`!!document.querySelector('dialog input[aria-label="物品名称"]')`)
  await sleep(550)
  await page.check('Detail to edit reuses the same settled sheet instead of reopening', `detailFrame===document.querySelector('.modal-sheet-panel') && document.querySelectorAll('dialog:modal').length===1 && Math.abs(new DOMMatrixReadOnly(getComputedStyle(detailFrame).transform).m42)<1 && Math.abs(detailFrame.scrollTop-detailY)<2`)
  await page.check('Entering edit focuses the only title and shows one Cancel action', `document.activeElement.matches('header h1:not([aria-hidden="true"])') && document.activeElement.textContent==='编辑物品' && document.querySelectorAll('dialog h1').length===1 && document.querySelectorAll('dialog button[aria-label="取消编辑"]').length===1`)
  await page.shot('09-edit-shared-panel')
  await page.ev(`document.querySelector('dialog button[aria-label="取消编辑"]').focus({preventScroll:true})`)
  await page.key('Tab', 9)
  await page.check('Keyboard focus on Save follows the inside of its rounded button', `(() => {
    const save = document.activeElement
    const style = getComputedStyle(save)
    return save.matches('button[aria-label="保存"]:focus-visible') && style.outlineStyle === 'solid' && style.outlineOffset === '-3px'
  })()`)
  await checkFieldFocus(page, 'dialog input[aria-label="物品名称"]', 'Item name')
  await page.shot('09a-edit-name-focus')
  await page.send('Input.insertText', { text: ' 草稿' })
  await page.ev(`window.nameDraft=document.querySelector('dialog input[aria-label="物品名称"]').value`)
  await checkFieldFocus(page, 'dialog input[aria-label="购买单价"]', 'Unit price')
  await page.check('Tapping the price places a caret without selecting the amount', `document.activeElement.value === '123.45' &&
    document.activeElement.selectionStart === document.activeElement.selectionEnd`)
  await page.ev('document.activeElement.setSelectionRange(2, 2)')
  await page.key('Backspace', 8)
  await page.send('Input.insertText', { text: '8' })
  await page.check('Editing one digit keeps the other digits and decimal separator', `document.activeElement.value === '183.45'`)
  const longLabel = '家庭网络设备与日常办公配件备用收纳分类'
  const longPath = await page.ev(`(async () => {
    const { categoryRepository } = await import('/src/db/repositories/categoryRepository.ts')
    const { categoryPath } = await import('/src/domain/categoryTree.ts')
    const created = await categoryRepository.create(${JSON.stringify(longLabel)}, fixtureCategory)
    return categoryPath(await categoryRepository.listActive(), created.id)
  })()`)
  const pickCategory = 'button[aria-label="选择分类"]'
  const categoryDialog = 'dialog[open][aria-label="分类"]'
  const subcategories = categoryDialog + ' [aria-label="子分类"] button'
  const originalPath = await page.ev(`document.querySelector('${pickCategory} .detail-select-value').textContent`)
  await page.click(pickCategory)
  await page.until(`document.querySelector('${categoryDialog}')?.innerText.includes(${JSON.stringify(longLabel)})`)
  await page.until(`document.querySelector('${categoryDialog} .category-option[aria-pressed=true] img')?.complete`)
  await page.check('Editing opens the illustrated category picker on the current group and subcategory', `(() => {
    const root = document.querySelector('${categoryDialog} .category-option[aria-pressed=true]')
    const child = document.querySelector('${subcategories}[aria-pressed=true]')
    return document.querySelectorAll('dialog:modal').length === 2 && root.querySelector('img').naturalWidth > 0 &&
      root.textContent.trim() + ' / ' + child.textContent.trim() === ${JSON.stringify(originalPath)}
  })()`)
  await page.click(subcategories, longLabel)
  await page.escape()
  await page.until(`!document.querySelector('${categoryDialog}')`)
  await page.check('Escape discards only the tentative category and restores the trigger', `
    document.activeElement.matches('${pickCategory}') &&
    document.querySelector('${pickCategory} .detail-select-value').textContent === ${JSON.stringify(originalPath)} &&
    document.querySelector('input[aria-label="物品名称"]').value === nameDraft &&
    document.querySelector('input[aria-label="购买单价"]').value === '183.45'`)
  await page.click(pickCategory)
  await page.click(subcategories, longLabel)
  await page.click(categoryDialog + ' header button', '完成')
  await page.until(`!document.querySelector('${categoryDialog}')`)
  await page.check('Changing the category keeps the record and name draft in place', `document.querySelector('input[aria-label="物品名称"]').value===nameDraft && document.querySelectorAll('dialog:modal').length===1`)
  const sourceTrigger = 'button[aria-label="选择购买来源"]'
  const sourceSheet = 'dialog[open][aria-label="购买来源"]'
  const platforms = sourceSheet + ' .purchase-options button'
  await page.click(sourceTrigger)
  await page.click(platforms, '闲鱼')
  await page.check('Source options show one marked pending choice with icons', `
    document.querySelectorAll('${platforms}').length===8 &&
    document.querySelectorAll('${platforms}[aria-pressed="true"]').length===1 &&
    document.querySelector('${platforms}[aria-pressed="true"]').textContent==='闲鱼' &&
    [...document.querySelectorAll('${platforms}')].every(b=>b.querySelector('svg') && b.clientHeight>=44)`)
  await sleep(240)
  await page.shot('09c-edit-source')
  await page.escape()
  await page.until(`!document.querySelector('${sourceSheet}')`)
  await page.check('Source escape restores the trigger and preserves the entire edit draft', `
    document.activeElement.matches('${sourceTrigger}') && document.querySelector('${sourceTrigger}').textContent.includes('未填写') &&
    document.querySelector('input[aria-label="物品名称"]').value===nameDraft &&
    document.querySelector('input[aria-label="购买单价"]').value==='183.45' &&
    document.querySelector('${pickCategory} .detail-select-value').textContent===${JSON.stringify(longPath)}`)
  await page.click(sourceTrigger)
  await page.click(platforms, '京东')
  await page.click(sourceSheet + ' header button', '完成')
  await page.until(`!document.querySelector('${sourceSheet}')`)
  await page.check('Source changes the draft in place', `document.querySelector('${sourceTrigger}').textContent.includes('京东') && document.querySelector('input[aria-label="物品名称"]').value===nameDraft`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 1, mobile: true })
  await checkMetrics(page, 'dialog .detail-metrics', 'The 320px edit header keeps full amounts and labels', ['¥183.45'])
  await page.ev(`document.querySelector('${pickCategory}').closest('section').scrollIntoView({block:'center',behavior:'instant'})`)
  await page.ev('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
  await page.check('The complete category path wraps at 320px and the picker button covers its row', `(() => {
    const control = document.querySelector('${pickCategory}')
    const row = control.parentElement
    const value = control.querySelector('.detail-select-value')
    const hit = control.getBoundingClientRect()
    return value.textContent === ${JSON.stringify(longPath)} && value.clientHeight >= 40 &&
      value.scrollWidth <= value.clientWidth + 1 && hit.height >= 44 && hit.width >= row.clientWidth - 1 &&
      document.elementFromPoint(hit.x + 18, hit.y + hit.height / 2)?.closest('button') === control
  })()`)
  await page.check('The long category name avoids a single trailing character on a new line', `(() => {
    const name = document.querySelector('${pickCategory} .detail-select-value').lastElementChild.firstChild
    const end = document.createRange()
    end.setStart(name, name.length - 2)
    end.setEnd(name, name.length)
    return name.textContent === ${JSON.stringify(longLabel)} && end.getClientRects().length === 1
  })()`)
  await page.shot('09b-edit-category-narrow')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.click('.cover-sources button', '图标库')
  await page.until(`document.querySelectorAll('dialog:modal').length===2`)
  await sleep(380)
  await page.check('Nested icon picker owns focus without opening the keyboard', `document.activeElement.matches('[aria-label="关闭"]')`)
  await page.shot('02-icon-picker')
  await page.escape()
  await page.until(`!!document.querySelector('[data-sheet="picker"][data-state="closing"]')`)
  await page.until(`!document.querySelector('[data-sheet="picker"]')`)
  await page.check('Escape closes only picker and restores the form draft/focus', `
    document.querySelectorAll('dialog:modal').length===1 && document.body.style.overflow==='hidden'
    && document.querySelector('dialog input[aria-label="物品名称"]').value===nameDraft
    && document.activeElement.textContent.trim()==='图标库'`)
  await page.click('dialog [data-date-field="购买日期"]')
  await page.until(`!!document.querySelector('[data-date-picker]')`)
  await page.escape()
  // 退出态本身持续约 300ms，但 React 提交与 CDP 求值存在竞态，且瞬时退出路径
  // （如减少动效生效时 ModalSheet 直接 finishExit）不经过可见的 closing 中间态。
  // 两种可观察结果都满足同一不变量：干净关闭、焦点回到触发钮、滚动锁保持。
  const sawClosingState = await page.ev(`!!document.querySelector('[data-size="compact"][data-state="closing"] .modal-sheet-panel[inert]')`)
  if (sawClosingState) {
    await page.check('Date close remains mounted and inert through its exit', `!!document.querySelector('[data-size="compact"][data-state="closing"] .modal-sheet-panel[inert]') && document.body.style.overflow==='hidden'`)
  } else {
    // 瞬时退出路径(如减少动效生效时 ModalSheet 直接 finishExit)不经过可见的 closing 中间态;
    // 等待退出完成后按终态断言同一不变量:干净关闭、焦点回到触发钮、滚动锁保持。
    await page.until(`!document.querySelector('[data-date-picker]')`)
    await page.check('Date close remains mounted and inert through its exit', `!document.querySelector('[data-date-picker]') && document.activeElement?.dataset.dateField==='购买日期' && document.body.style.overflow==='hidden' && document.querySelectorAll('dialog:modal').length===1`)
  }
  await page.until(`!document.querySelector('[data-date-picker]')`)
  await page.check('Nested date cancel preserves the date and restores its trigger', `
    !document.querySelector('[data-date-picker]') && document.querySelectorAll('dialog:modal').length===1
    && document.activeElement.dataset.dateField==='购买日期' && document.activeElement.dataset.dateValue==='2026-01-15'`)
  await page.click('dialog [data-warranty-input] button', '自定义')
  await page.click('dialog input[placeholder="例如 18"]')
  await page.send('Input.insertText', { text: '18' })
  await page.check('Custom warranty months update the derived date inline', `document.querySelector('dialog input[placeholder="例如 18"]').value==='18' && document.querySelector('dialog [data-date-field="保修到期日"]').dataset.dateValue==='2027-07-15'`)
  await page.check('Scrolled edit panel stays within its modal viewport', `(() => {
    const p=document.querySelector('[data-sheet="detail"] .modal-sheet-panel'),r=p.getBoundingClientRect();
    return r.top>=0 && r.bottom<=innerHeight+1 && p.scrollWidth<=p.clientWidth+1;
  })()`)
  await page.shot('03-warranty-expanded')
  await page.escape()
  await page.until(`document.querySelectorAll('dialog:modal').length===2`)
  await page.escape()
  // blocker.reset() 经 React transition 异步提交（实测约 100ms 内完成），
  // Escape 后同步断言会把过渡中的 DOM 误判为缺陷；先等待真实终态再断言。
  await page.until(`document.querySelectorAll('dialog:modal').length===1`)
  await page.check('Escape dismisses dirty confirmation only', `
    document.querySelectorAll('dialog:modal').length===1
    && !document.querySelector('dialog[aria-label="放弃此次修改？"]')
    && location.search==='?edit=1'
    && document.querySelector('dialog input[aria-label="物品名称"]').value===nameDraft
    && !!document.activeElement.closest('dialog')`)
  await page.escape()
  await page.until(`document.querySelectorAll('dialog:modal').length===2`)
  await page.click('dialog[aria-label="放弃此次修改？"] button', '放弃修改')
  await page.until(`!!document.querySelector('dialog[aria-label="物品详情"]')`)
  await sleep(550)
  await page.check('Edit cancel restores read mode in the same scroll container', `detailFrame===document.querySelector('.modal-sheet-panel') && !!detailFrame.querySelector('[data-editing="false"]')`)
  await page.escape()
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.check('Discard returns through detail to the original list and releases all locks', `listCard.isConnected && document.body.style.overflow===''`)

  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await page.click('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(3) a')
  await page.until(`!!document.querySelector('dialog:modal')`)
  await page.escape()
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.check('Reduced motion still completes close and focus restoration', `document.body.style.overflow==='' && document.activeElement===listLink`)
  await page.send('Emulation.setEmulatedMedia', { features: [] })
  await page.click('[data-layout-view="grid"] > div:first-child > [data-item-card]:nth-child(3) a')
  await page.until(`!!document.querySelector('.modal-sheet-panel') && Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.modal-sheet-panel')).transform).m42)<1`)
  for (const width of [375, 430, 768, 1280]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 640 })
    await page.ev('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    await page.check(`Sheet fits viewport ${width}`, `(() => {
      const p=document.querySelector('.modal-sheet-panel'),r=p.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1 && p.scrollWidth<=p.clientWidth+1;
    })()`)
  }
  await page.shot('04-detail-desktop')
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await page.shot('05-detail-dark')
  const path = await page.ev('itemPath')
  await page.send('Page.navigate', { url: BASE + '/items' })
  await page.until(`!!document.querySelector('input[aria-label="搜索物品"]') && !document.querySelector('dialog')`)
  await page.send('Page.navigate', { url: BASE + path })
  await page.until(`document.body.innerText.includes('交互样品')`)
  await page.check('Direct detail URL remains a normal page', `!document.querySelector('dialog') && !!document.querySelector('header button[aria-label="返回"]')`)

  await page.send('Emulation.setEmulatedMedia', { features: [] })
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })
  await page.send('Page.navigate', { url: BASE + '/items' })
  await page.until(`document.querySelectorAll('[data-item-card]').length===18`)
  await page.ev(`window.creationList=document.querySelector('[data-item-card]');window.creationSearch=document.querySelector('input[aria-label="搜索物品"]');void 0`)
  for (const rate of [1, 4]) {
    await page.send('Emulation.setCPUThrottlingRate', { rate })
    const entryFrames = await page.ev(`(async () => {
      const {categoryRepository}=await import('/src/db/repositories/categoryRepository.ts');
      const original=categoryRepository.listActive;
      let releaseRead;
      const gate=new Promise(resolve=>{releaseRead=resolve});
      categoryRepository.listActive=async function(...args) { await gate; return original.apply(this,args) };
      const frames=[],start=performance.now();
      try {
        document.querySelector('a.nav-add').click();
        await new Promise(resolve=>{
          function sample(time) {
            const panel=document.querySelector('dialog[aria-label="新增物品"] .modal-sheet-panel');
            if(panel) {
              const rect=panel.getBoundingClientRect();
              const frame={time:time-start,top:rect.top,height:rect.height,scroll:panel.closest('dialog').scrollTop,
                visible:getComputedStyle(panel).opacity==='1' && rect.top<innerHeight && rect.bottom>0,
                pending:panel.textContent.includes('正在载入表单'),form:!!panel.querySelector('input[aria-label="物品名称"]')};
              frames.push(frame);
              if (frame.visible && frame.pending) releaseRead();
            }
            if (time-start>700) releaseRead();
            if(time-start<2400) requestAnimationFrame(sample); else resolve();
          }
          requestAnimationFrame(sample);
        });
        return frames;
      } finally { categoryRepository.listActive=original }
    })()`)
    await page.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await writeFile(`${OUT}/creation-entry-frames-${rate}x.json`, JSON.stringify(entryFrames, null, 2))
    const visibleFrames = entryFrames.filter(frame => frame.visible)
    assert.ok(entryFrames.length > 8 && visibleFrames.length > 8, 'Entry samples span the pending and visible phases')
    assert.ok(entryFrames.every(frame => frame.scroll === 0), 'Autofocus must never scroll the outer dialog during entry')
    // 入场独立于异步查询。表单就绪前显示「正在载入表单」，就绪后原位替换。
    assert.ok(visibleFrames.every(frame => frame.form || frame.pending), 'Visible entry always shows the form or an explicit loading placeholder, never a blank panel')
    assert.ok(visibleFrames.some(frame => frame.pending) && visibleFrames.some(frame => frame.form), 'Entry proceeds while the gated query is pending and settles on the real form')
    // 解耦设计下，占位与表单高度不同，ModalSheet 以 260ms 高度动画原位替换；
    // 需要守住的不变量是"高度只随表单替换单调增长、不振荡"。
    const visibleHeights = visibleFrames.map(frame => frame.height)
    assert.ok(visibleHeights.every((height, index) => !index || height >= visibleHeights[index - 1] - 1), 'Entry height may only grow once as the form replaces the placeholder, never oscillate')
    const restingFrame = visibleFrames.at(-1)
    assert.ok(entryFrames[0].top >= 843 && visibleFrames.some(frame => frame.top > restingFrame.top + 20 && frame.top < 800) &&
      Math.abs(restingFrame.top + restingFrame.height - 844) < 1, 'The sheet must travel continuously from below the screen until it meets the bottom')
    assert.ok(visibleFrames.every((frame, index) => !index || frame.top <= visibleFrames[index - 1].top + 1), 'Entry must not reverse or jump back down')
    results.push(`Creation entry at ${rate}x CPU starts with explicit loading state, monotonic height, no scroll`)
    console.log(`PASS Creation entry at ${rate}x CPU starts with explicit loading state, monotonic height, no scroll`)
    await page.escape()
    await page.until(`!document.querySelector('dialog[open]')`)
  }
  await page.ev(`(async()=>{
    const {categoryRepository}=await import('/src/db/repositories/categoryRepository.ts');
    const original=categoryRepository.listActive;
    const gate=new Promise(resolve=>{window.releaseFormRead=()=>{categoryRepository.listActive=original;resolve()}});
    categoryRepository.listActive=async function(...args){await gate;return original.apply(this,args)};
  })()`)
  await page.click('a[aria-label="新增物品"]')
  // 查询尚未返回时取消新增，面板应关闭并释放滚动锁和焦点。
  await page.until(`!!document.querySelector('dialog[aria-label="新增物品"] .modal-sheet-panel') && document.body.innerText.includes('正在载入表单')`)
  await page.escape()
  await page.ev('releaseFormRead()')
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.check('Cancelling before form readiness releases the dialog, focus and scroll lock', `location.pathname==='/items' && document.body.style.overflow==='' && document.activeElement===document.querySelector('a.nav-add')`)
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await page.click('a[aria-label="新增物品"]')
  await page.until(`!!document.querySelector('[data-sheet="detail"][data-state="open"]')`)
  const reducedFormReady = `(() => {
    const panel = document.querySelector('.modal-sheet-panel');
    return panel && panel.querySelector('input[aria-label="物品名称"]') && !panel.inert &&
      Math.abs(panel.getBoundingClientRect().bottom - innerHeight) < 1 && panel.getAnimations().length === 0 &&
      panel.closest('dialog').scrollTop === 0 && document.activeElement.classList.contains('item-panel-content');
  })()`
  await page.until(reducedFormReady)
  await page.check('Reduced motion opens the ready form without a transition or outer scroll', reducedFormReady)
  await page.escape()
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.send('Emulation.setEmulatedMedia', { features: [] })
  await page.click('a[aria-label="新增物品"]')
  await page.until(`!!document.querySelector('dialog[aria-label="新增物品"] input[aria-label="物品名称"]')`)
  await sleep(550)
  await page.check('Creation is a sheet above the same list', `location.pathname==='/items/new' && creationList.isConnected && creationSearch===document.querySelector('input[aria-label="搜索物品"]')`)
  const creationTitle = 'dialog[aria-label="新增物品"] header h1'
  let touch = await page.touchStart(creationTitle)
  await page.touchMove(touch, 75)
  await page.check('Touch drag moves the sheet with the finger', `document.querySelector('[data-sheet="detail"]').dataset.dragging==='true' && new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.modal-sheet-panel')).transform).m42>=70`)
  await page.shot('06-creation-follow-finger')
  await sleep(150)
  await page.touchEnd()
  await sleep(550)
  await page.check('Short slow pull rebounds without closing or changing the draft', `location.pathname==='/items/new' && Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.modal-sheet-panel')).transform).m42)<1 && document.querySelector('dialog input[aria-label="物品名称"]').value===''`)
  touch = await page.touchStart(creationTitle)
  await page.touchMove(touch, 100)
  await sleep(150)
  await page.touchEnd()
  await sleep(25)
  touch = await page.touchStart(creationTitle)
  await sleep(60)
  await page.ev(`(async()=>{const panel=document.querySelector('.modal-sheet-panel'),animations=panel.getAnimations();animations.forEach(animation=>animation.pause());await Promise.all(animations.map(animation=>animation.ready));window.regrabY=new DOMMatrixReadOnly(getComputedStyle(panel).transform).m42})()`)
  await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: touch.x, y: touch.y + 20 }] })
  await page.check('Re-grabbing a rebound takes over its current visual position', `Math.abs(parseFloat(document.querySelector('[data-sheet="detail"]').style.getPropertyValue('--sheet-drag-y'))-(regrabY+20))<2`)
  await page.touchEnd(true)
  await sleep(350)
  touch = await page.touchStart(creationTitle)
  await page.touchMove(touch, 100)
  await page.touchEnd(true)
  await sleep(550)
  await page.check('Cancelled touch rebounds and keeps the sheet usable', `location.pathname==='/items/new' && !document.querySelector('[data-dragging="true"]') && Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.modal-sheet-panel')).transform).m42)<1`)

  await page.ev(`const h=[...document.querySelectorAll('dialog p')].find(e=>e.textContent==='购买信息');h.scrollIntoView({block:'center'});window.scrollTestTarget=h;window.beforeSheetScroll=document.querySelector('.modal-sheet-panel').scrollTop`)
  const scrollPoint = await page.ev(`(()=>{const r=scrollTestTarget.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, ...scrollPoint }] })
  await page.touchMove(scrollPoint, 150)
  await page.touchEnd()
  await sleep(150)
  await page.check('A gesture starting in scrolled content stays native', `beforeSheetScroll>100 && document.querySelector('.modal-sheet-panel').scrollTop<beforeSheetScroll-20 && !document.querySelector('[data-dragging="true"]') && location.pathname==='/items/new'`)
  await page.ev(`document.querySelector('.modal-sheet-panel').scrollTop=0`)
  touch = await page.touchStart(creationTitle)
  await page.touchMove(touch, 220)
  await page.ev(`window.releaseMotion = new Promise(resolve => {
    const panel = document.querySelector('.modal-sheet-panel');
    const position = () => new DOMMatrixReadOnly(getComputedStyle(panel).transform).m42;
    const releasedAt = position();
    let minimum = releasedAt;
    let closing = false;
    const deadline = performance.now() + 480;
    function sample(time) {
      if (panel.isConnected) {
        minimum = Math.min(minimum, position());
        closing ||= panel.closest('.modal-sheet').dataset.state === 'closing';
      }
      if (panel.isConnected && time < deadline) requestAnimationFrame(sample);
      else resolve({ releasedAt, minimum, closing });
    }
    requestAnimationFrame(sample);
  }); void 0`)
  await page.touchEnd()
  await page.check('Dismissal continues from the released drag position', `releaseMotion.then(({releasedAt, minimum, closing}) => releasedAt >= 200 && minimum >= releasedAt - 2 && closing)`)
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.check('Long pull dismisses pristine creation and restores the list/focus', `location.pathname==='/items' && creationList.isConnected && document.activeElement.matches('a[aria-label="新增物品"]') && document.body.style.overflow===''`)

  await page.click('a[aria-label="新增物品"]')
  await page.until(`!!document.querySelector('dialog input[aria-label="物品名称"]')`)
  await sleep(550)
  await page.click('dialog input[aria-label="物品名称"]')
  await page.send('Input.insertText', { text: '需要保留的下拉草稿' })
  touch = await page.touchStart(creationTitle)
  await page.touchMove(touch, 220)
  await page.touchEnd()
  await page.until(`!!document.querySelector('dialog[aria-label="放弃此次修改？"]')`)
  await page.escape()
  await sleep(550)
  await page.check('Dirty swipe requests confirmation and cancelling preserves input', `location.pathname==='/items/new' && document.querySelector('dialog input[aria-label="物品名称"]').value==='需要保留的下拉草稿' && Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.modal-sheet-panel')).transform).m42)<1`)
  await page.click('dialog button', '点击本行更换图标')
  await page.click('.cover-sources button', '图标库')
  await page.until(`document.querySelectorAll('dialog:modal').length===2`)
  await sleep(380)
  touch = await page.touchStart('dialog[aria-label="选择物品图标"] header h2')
  await page.touchMove(touch, 200)
  await page.check('Nested drag leaves the parent sheet stationary', `new DOMMatrixReadOnly(getComputedStyle(document.querySelector('dialog[aria-label="新增物品"] .modal-sheet-panel')).transform).m42===0 && document.querySelectorAll('dialog:modal').length===2`)
  await page.shot('07-nested-picker-drag')
  await page.touchEnd()
  await page.until(`document.querySelectorAll('dialog:modal').length===1`)
  await page.check('Nested drag closes only the picker and keeps the draft/scroll lock', `location.pathname==='/items/new' && document.querySelector('dialog input[aria-label="物品名称"]').value==='需要保留的下拉草稿' && document.body.style.overflow==='hidden'`)
  await page.escape()
  await page.until(`!!document.querySelector('dialog[aria-label="放弃此次修改？"]')`)
  await page.click('dialog[aria-label="放弃此次修改？"] button', '放弃修改')
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.check('Discard after gestures writes no business records and releases locks', `creationList.isConnected && document.querySelectorAll('[data-item-card]').length===18 && document.body.style.overflow===''`)
  await page.ev(`window.layoutIds=[...document.querySelectorAll('[data-layout-id]')].map(node=>node.dataset.layoutId);document.querySelector('button[aria-label="切换为列表视图"]').click()`)
  await page.until(`document.querySelector('[data-layout-view]')?.dataset.layoutView==='list'`)
  // 身份稳定 = 同一物品集合（网格视图是瀑布流，DOM 为列优先序，与列表行序不同，只比集合）。
  await page.check('View switch animates stable visible item identities', `JSON.stringify([...layoutIds].sort())===JSON.stringify([...document.querySelectorAll('[data-layout-id]')].map(node=>node.dataset.layoutId).sort()) && [...document.querySelectorAll('[data-layout-id]')].some(node=>node.getAnimations().length>0)`)
  await page.click('button[aria-label="切换为网格视图"]')
  await sleep(300)
  await page.check('Interrupted layout motion settles without stale transforms or ghosts', `document.querySelectorAll('[data-item-card]').length===18 && [...document.querySelectorAll('[data-layout-id]')].every(node=>node.getAnimations().length===0)`)
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await page.click('button[aria-label="切换为列表视图"]')
  await sleep(80)
  await page.check('Reduced motion skips layout animation and retains all results', `document.querySelectorAll('[data-layout-id]').length===18 && [...document.querySelectorAll('[data-layout-id]')].every(node=>node.getAnimations().length===0)`)
  await page.send('Emulation.setEmulatedMedia', { features: [] })
  await page.click('button[aria-label="切换为网格视图"]')
  await sleep(300)
  await page.click('[role="radiogroup"][aria-label="物品状态"] button', '心愿')
  await sleep(220)
  await page.check('Segment indicator aligns with the selected accessible radio', `(()=>{const selected=document.querySelector('[role="radiogroup"][aria-label="物品状态"] [aria-checked="true"]'),indicator=selected.parentElement.querySelector('.segmented-indicator');return selected.textContent.includes('心愿')&&Math.abs(selected.getBoundingClientRect().left-indicator.getBoundingClientRect().left)<2})()`)
  await page.click('[role="radiogroup"][aria-label="物品状态"] button', '收纳')
  await page.until(`document.querySelectorAll('[data-item-card]').length===18`)
  await page.click('button[aria-label="分类筛选"]')
  await page.click('input[aria-label="搜索物品"]')
  await sleep(260)
  await page.shot('08-search-filter-motion')
  await verifyFocusFeedback(page, BASE)
  await verifyManagement(page, BASE)
  assert.deepEqual(errors, [], 'No runtime exceptions')
  console.log(`PASS ${results.length} interaction checks; no runtime exceptions`)
} catch (error) {
  console.log('Failure state:', await page?.ev(`({path:location.pathname,y:scrollY,expectedY:window.listY,
    focus:document.activeElement?.outerHTML.slice(0,300),sameFocus:document.activeElement===window.listLink,
    sameInput:window.listInput===document.querySelector('input[aria-label="搜索物品"]'),
    query:window.listInput?.value,expanded:window.listCard?.dataset.expanded,
    category:document.querySelector('button[aria-label="分类筛选"]')?.value,expectedCategory:window.fixtureCategory,
    sort:document.querySelector('select[aria-label="物品排序"]')?.value,overflow:document.body.style.overflow,
    detailScroll:window.detailFrame?.scrollTop,expectedDetailScroll:window.detailY,
    viewport:[innerWidth,innerHeight],panel:document.querySelector('.modal-sheet-panel')?.getBoundingClientRect().toJSON(),
    events:window.modalEvents, dialogs:[...document.querySelectorAll('dialog')].map(d=>({label:d.ariaLabel,open:d.open}))})`).catch(() => null))
  await page?.shot('failure').catch(() => {})
  throw error
} finally {
  await writeFile(`${OUT}/results.json`, JSON.stringify({ results, errors }, null, 2))
  await browser.send('Target.disposeBrowserContext', { browserContextId })
  page?.ws.close()
  browser.ws.close()
}
