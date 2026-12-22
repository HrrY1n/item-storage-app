// Project-local Edge :9222 and Vite :5173. Disposable fixtures only; all API requests are intercepted.
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
const BASE = process.env.DEV_BASE ?? 'http://127.0.0.1:5173', CDP = `http://127.0.0.1:${process.env.EDGE_TEST_PORT ?? '9222'}`
const motion = process.argv.includes('--motion')
const OUT = process.env.VERIFY_OUTPUT ?? (motion ? '.tmp/visual-motion/after' : '.tmp/collection-review/run')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const observations = [], exceptions = [], requests = []
class Session {
  id = 0; pending = new Map()
  dialogs = []; acceptDialog = true
  constructor(ws) {
    this.ws = ws
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data)
      if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.text)
      if (data.method === 'Page.javascriptDialogOpening') {
        this.dialogs.push(data.params.type)
        void this.send('Page.handleJavaScriptDialog', { accept: this.acceptDialog })
      }
      if (data.method === 'Fetch.requestPaused') {
        const url = new URL(data.params.request.url)
        if (url.origin === BASE && !url.pathname.startsWith('/api/')) {
          void this.send('Fetch.continueRequest', {requestId:data.params.requestId})
          return
        }
        requests.push(url.pathname)
        void this.send('Fetch.fulfillRequest', { requestId: data.params.requestId, responseCode: 503, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from('{"error":"audit-local-only"}').toString('base64') })
      }
      const item = this.pending.get(data.id)
      if (!item) return
      clearTimeout(item.timer); this.pending.delete(data.id)
      data.error ? item.reject(new Error(JSON.stringify(data.error))) : item.resolve(data.result)
    })
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 15000)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async ev(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description)
    return result.result?.value
  }
  async wait(expression, label) {
    for (let i = 0; i < 80; i++) { if (await this.ev(expression)) return; await pause(50) }
    throw new Error('Not ready: ' + label)
  }
  async nav(route) {
    await this.send('Page.navigate', { url: BASE + route })
    await this.wait(`!!document.querySelector('main')`, route)
    await pause(350)
  }
  async click(text, selector = 'button') {
    assert(await this.ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.trim().startsWith(${JSON.stringify(text)})); if (!el || el.disabled) return false; el.click(); return true; })()`), 'Action missing: ' + text)
    await pause(150)
  }
  async fill(selector, text) {
    assert(await this.ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus(); el.select(); return true; })()`))
    await this.send('Input.insertText', { text })
    await pause(100)
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(`${OUT}/${name}.png`, Buffer.from(data, 'base64'))
  }
}
async function connect(url) {
  const ws = new WebSocket(url)
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }) })
  return new Session(ws)
}
assert.match(BASE, /^http:\/\/127\.0\.0\.1:\d+$/)
assert(resolve(OUT).startsWith(resolve('.tmp') + sep))
const port = new URL(CDP).port
const profile = JSON.parse(await readFile('.tmp/edge-test-' + port + '.pid.json', 'utf8'))
assert.equal(profile.profile, resolve('.tmp/edge-test-profile-'+port))
assert.equal(profile.port, Number(port))
assert(profile.args.includes('--user-data-dir='+profile.profile) && profile.args.includes('--disable-sync'))
await mkdir(OUT, {recursive:true})
const version = await (await fetch(CDP + '/json/version')).json()
assert.equal(new URL(version.webSocketDebuggerUrl).origin,'ws://127.0.0.1:'+port)
const browser = await connect(version.webSocketDebuggerUrl)
async function test(label, fn) {
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true })
  let page
  try {
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId })
    const target = (await (await fetch(CDP + '/json/list')).json()).find(target => target.id === targetId)
    page = await connect(target.webSocketDebuggerUrl)
    await page.send('Page.enable'); await page.send('Runtime.enable')
    await page.send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] })
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    const result = await fn(page)
    observations.push({ label, ...result })
    await writeFile(OUT + '/results-progress.json', JSON.stringify({observations, exceptions, interceptedApiPaths:requests}, null, 2))
    console.log(JSON.stringify({ label, ...result }))
  } catch (error) {
    await page?.shot('failure').catch(() => {})
    throw error
  } finally {
    page?.ws.close()
    await browser.send('Target.disposeBrowserContext', { browserContextId })
  }
}

const longText = 'TravelCase'.repeat(8)
async function add(page, name, category, icon, extra) {
  return page.ev(`(async () => {
    const { db } = await import('/src/db/db.ts')
    const { itemRepository } = await import('/src/db/repositories/itemRepository.ts')
    const date = new Date()
    date.setDate(date.getDate() + 3)
    const soon = [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
    const cat = (await db.categories.toArray()).find(c => c.name === ${JSON.stringify(category)} && !c.deletedAt)
    const { nearExpiry, tags, photo, ...fields } = ${JSON.stringify(extra)}
    const input = {name:${JSON.stringify(name)}, categoryId:cat.id, iconAssetId:${JSON.stringify('preset-'+icon)},
      tagIds:[],status:'owned', note:'',purchaseDate:'2026-10-20',purchasePriceCents:null, additionalCostCents:null,
      purchasePlatform:'jd',warrantyExpiresAt:null,disposedAt:null,disposalMethod:null,salePriceCents:null,disposalNote:null,
      ...(nearExpiry ? { expiresOn:soon, warrantyExpiresAt:soon } : {}), ...fields}
    if (tags) {
      const { tagRepository } = await import('/src/db/repositories/tagRepository.ts')
      for (const tag of tags) input.tagIds.push((await tagRepository.create(tag)).id)
    }
    if (photo) {
      // A local fixture exercises the binary cover path without using any personal media.
      const blob=await (await fetch('/icons/items/camera.webp')).blob()
      input.iconAssetId='fixture-camera'
      input.pendingAssets=[{id:input.iconAssetId,kind:'from_photo',blob,createdAt:new Date().toISOString()}]
    }
    const item = await itemRepository.create(input)
    return {id:item.id, category:cat.id}
  })()`)
}
const checking = !process.argv.includes('--baseline')
const button = name => `button[aria-label="${name}"]`
const detail = '[data-item-detail]'
const read = detail + '[data-editing="false"]'
const edit = detail + '[data-editing="true"]'

// Evaluate hit targets using the actual rendered layout, including any overlay.
async function target(page, selector, minHeight = 44) {
  const point = await page.ev(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)})
    if (!node) return null
    const { x, y, width, height, bottom, right } = node.getBoundingClientRect()
    const centerX = x + width/2, centerY = y + height/2
    return { x:centerX, y:centerY, width, height, bottom,
      visible: y >= -1 && x >= -1 && right <= innerWidth+1 && bottom <= visualViewport.height + 1,
      hit: !node.disabled && node.contains(document.elementFromPoint(centerX,centerY)) }
  })()`)
  assert(point?.visible && point.hit && point.height >= minHeight && point.width >= 44, selector+' '+JSON.stringify(point))
  return point
}
async function tap(page, selector) {
  const {x,y} = await target(page,selector)
  await page.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
  await page.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await pause(300)
}
const key = async (page, key) => {
  for (const type of ['keyDown','keyUp']) await page.send('Input.dispatchKeyEvent',{type,key,code:key})
  await pause(260)
}
const snapshot = page => page.ev(`import('/src/db/db.ts').then(async ({db}) =>
  Promise.all([db.items.toArray(), db.syncQueue.toArray()]))`)
async function checkToolbar(page, names) {
  const controls = []
  for (const name of names) controls.push(await target(page,detail+' header '+button(name)))
  for (let i=1; i<controls.length; i++) {
    const a=controls[i-1], b=controls[i]
    assert(a.x + a.width/2 <= b.x - b.width/2 + 1 && Math.abs(a.y-b.y)<2, 'toolbar overlap')
  }
}

async function checkScreen(page, name, metrics) {
  const expect = async expression => assert(await page.ev(expression), name+' '+expression)
  await expect('document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth')
  switch (name) {
    case 'empty':
      await expect('!document.querySelector("[data-item-card]") && !document.querySelector("main").innerText.includes("0 件物品")')
      await target(page, 'main a[href="/items/new"]')
      break
    case 'single':
      await expect(`!scrollY && document.querySelector('.overview-only-category') && !document.querySelector('.overview-totals,.overview-stack')
        && document.querySelector('.overview-counts').innerText.includes('分类总数')
        && !/[¥—]/.test(document.querySelector('.overview-asset-card').innerText)`)
      metrics.recentBottom = (await target(page, '.recent-list .item-card')).bottom
      metrics.navTop = await page.ev('document.querySelector("nav .nav-links").getBoundingClientRect().top')
      assert(metrics.recentBottom < metrics.navTop)
      await expect(`document.querySelector('.recent-list img').naturalWidth>0 &&
        document.querySelector('.recent-list .item-location').innerText==='书房/书桌第二层'`)
      break
    case 'category':
      await expect(`document.querySelector('.item-card').getBoundingClientRect().width >= innerWidth-42 &&
        document.querySelector('main').innerText.split('音频设备').length===2`)
      break
    case 'detail':
      await checkToolbar(page,['返回','编辑','更多操作'])
      await target(page, '.detail-location')
      await expect(`document.querySelector('.detail-heading h2').innerText==='无线耳机' &&
        document.querySelector('.detail-location').innerText.includes('第二层')`)
      metrics.visibleFields = await page.ev(`[...document.querySelectorAll('[data-record-section=purchase] .detail-spec')]
        .filter(el => {const r=el.getBoundingClientRect();return r.top>0 && r.bottom<=innerHeight && el.children.length>=2 &&
          el.children[1].innerText.trim() && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})
        .map(el=>el.firstElementChild.innerText)`)
      assert(metrics.visibleFields.length>=2, 'missing valued fields')
      break
    case 'multi':
      metrics.dualLocationBottom = await page.ev("document.querySelector('.recent-list .item-location').getBoundingClientRect().bottom")
      assert(metrics.dualLocationBottom < metrics.navTop)
      if (await page.ev('innerWidth===375')) assert((await target(page,'.recent-list .item-card')).bottom < metrics.navTop)
      await expect(`document.querySelector('.overview-reminder').innerText.includes('有效期至') &&
        document.querySelector('[aria-label=保修提醒]').innerText.includes('保修') &&
        document.querySelector('[aria-label=保修提醒]').getBoundingClientRect().bottom <= document.querySelector('#recent-items-title').getBoundingClientRect().top &&
        document.querySelectorAll('.overview-stack span').length >= 2`)
      break
    case 'list':
      await expect(`!document.querySelector('[aria-label="数量 1"]') && !!document.querySelector('[aria-label="数量 2"]') &&
        ['3 天后到期','保修即将到期','总投入','日均成本','US$'].every(t=>document.querySelector('main').innerText.includes(t))`)
      break
    case 'list-none':
    case 'none': {
      const keyboardHeight = await page.ev(`(() => {
        if (document.activeElement.type!=='search') return null
        Object.defineProperty(visualViewport,'height',{configurable:true,value:innerWidth===320?280:340})
        visualViewport.dispatchEvent(new Event('resize'))
        return visualViewport.height
      })()`)
      assert(keyboardHeight)
      await pause(120)
      const message = name === 'list-none' ? '没有匹配的物品' : '没有找到匹配的物品'
      await expect(`document.querySelector('main [role=status]').innerText.includes('${message}')`)
      const label = await target(page,'main [role=status]',12)
      const action = await target(page, name === 'list-none' ? '.collection-results button' : button('清空'))
      metrics[name] = {keyboardHeight, messageBottom:label.bottom, actionBottom:action.bottom}
      await page.ev("delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'))")
      break
    }
    case 'history': {
      const history = 'section[aria-label=最近搜索] '
      await target(page, history+'button')
      await expect(`[...document.querySelectorAll('section[aria-label=最近搜索] button')].every(b=>
        b.scrollWidth<=b.clientWidth+1 && b.getBoundingClientRect().height>=44)`)
      await tap(page, history+'div:last-child button')
      assert.equal(await page.ev('document.querySelector("input[type=search]").value'),longText)
      await page.click('',button('清空'))
      await pause(200)
      await tap(page, history+'button')
      await expect('!document.querySelector("section[aria-label=最近搜索]")')
      break
    }
    case 'manage':
      await expect(`['手机与平板','存储设备','键鼠与输入设备'].every(name=>[...document.querySelectorAll('main p')].some(p=>
        p.innerText===name && p.scrollWidth<=p.clientWidth+1 && p.scrollHeight<=p.clientHeight+1))`)
      break
    case 'calendar':
    case 'settings': {
      const selected = '.view-switch [aria-checked=true]'
      const before = await target(page,selected)
      await page.ev(`document.querySelector('${selected}').focus()`)
      await key(page,'ArrowRight')
      const next = await target(page,selected)
      assert(next.x>before.x && next.y===before.y && Math.abs(next.width-before.width)<1)
      await expect(`document.activeElement.matches('${selected}') &&
        getComputedStyle(document.querySelector('.view-switch .segmented-indicator')).backgroundColor !==
        getComputedStyle(document.querySelector('.view-switch .segmented-control')).backgroundColor`)
      await key(page,'ArrowLeft')
      if (name==='calendar') {
        await page.ev(`(() => {
          const today = document.querySelector('button[aria-current=date]')
          const month = today.ariaLabel.split('月')[0] + '月'
          ;[...document.querySelectorAll('button[aria-pressed=false]')].find(b=>b.ariaLabel?.startsWith(month)).click()
        })()`)
        await expect(`!!document.querySelector('button[aria-current=date][aria-pressed=false]')`)
      }
      break
    }
  }
}

// Each route must preserve its original history entry, scroll and filters.
async function roundTrip(page, selector, name, visit) {
  await page.ev(`document.querySelector('${selector}').scrollIntoView({block:'center',behavior:'instant'})`)
  await pause(220)
  const state = () => page.ev(`[location.pathname, location.search, history.state.key, scrollY,
    document.querySelector('main input[type=search]')?.value,document.querySelector('main [role=radio][aria-checked=true]')?.innerText]`)
  const before = await state()
  await page.shot(name+'-start')
  await tap(page,selector)
  await page.wait(`!!document.querySelector('${read} .detail-location')`,name)
  await pause(350)
  await page.shot(name+'-open')
  if (visit) await visit()
  await tap(page,read+' header '+button('返回'))
  await page.wait('!document.querySelector("dialog[open]")',name+' return')
  await pause(300)
  const after = await state()
  await page.shot(name+'-return')
  assert.deepEqual(after,before,name+' state changed')
  return {entry:name,scrollBefore:before[3],scrollAfter:after[3],query:after[4],sameHistory:true}
}

async function verifyRoutes(page) {
  await page.send('Emulation.setDeviceMetricsOverride',{width:375,height:667,deviceScaleFactor:1,mobile:true})
  await page.send('Emulation.setTouchEmulationEnabled',{enabled:true})
  await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]})
  await page.nav('/')
  const addHeadset = extra => add(page,'无线耳机','音频设备','earbuds',extra)
  const a = await addHeadset({containerPath:'书房/抽屉',tags:['通勤','备用']})
  const b = await addHeadset({containerPath:'玄关/背包'})
  await add(page,'随身相机','摄影摄像','camera',{nearExpiry:true,currency:'USD',purchasePriceCents:25800})
  const sold = await add(page,'旧耳机','音频设备','headphones',{containerPath:'客厅/收纳篮',status:'disposed',disposalMethod:'sold',
    purchasePriceCents:8900,disposedAt:'2026-11-16',salePriceCents:5012})
  await page.nav('/')
  const check = async expression => assert(await page.ev(expression),expression)
  const paths = []
  const link = id => `a[href="/items/${id}"]`
  const initial = await snapshot(page)
  await check(`!document.querySelector('.overview-totals') && document.querySelector('main').innerText.includes('50.12')`)
  await check(`['#通勤','#备用','原位置','已售出','2026年11月16日'].every(str=>document.querySelector('.recent-list').innerText.includes(str))`)
  await check(`document.querySelectorAll('.overview-reminder').length===1 && document.querySelectorAll('.overview-reminder time').length===2`)
  await page.shot('sale-cny')
  await tap(page,button('关闭保修提醒'))
  await check(`!document.querySelector('[aria-label=保修提醒]') && document.querySelector('.overview-reminder').innerText.includes('有效期至')`)
  await page.shot('expiry-kept')
  const choose = async value => {
    await page.ev(`(() => {
      const currency=document.querySelector('select[aria-label=资产统计币种]')
      currency.value='${value}';currency.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
    await pause(180)
  }
  await tap(page,button('隐藏资产金额'))
  await check(`!document.querySelector('main').innerText.includes('50.12')`)
  await choose('USD')
  await check(`!document.querySelector('.overview-week') && !document.querySelector('main').innerText.includes('258') &&
    document.querySelector('.overview-totals').innerText.includes('••••')`)
  await page.shot('hidden-usd')
  await tap(page,button('显示资产金额'))
  await check(`document.querySelector('.overview-totals').innerText.includes('258') && !document.querySelector('main').innerText.includes('50.12')`)
  await page.shot('shown-usd')
  paths.push(await roundTrip(page,'.recent-list '+link(a.id),'home',async()=>{
    await checkToolbar(page,['返回','编辑','更多操作'])
    await tap(page,read+' '+button('编辑'))
    await page.wait(`!!document.querySelector('${edit} input[aria-label=物品名称]')`,'editing')
    await checkToolbar(page,['取消编辑','保存','更多操作'])
    await check('!document.querySelector(".detail-menu") && document.querySelectorAll("dialog[open]").length===1')
    await page.shot('edit')
    await page.fill(edit+' input[aria-label=物品名称]','只用于取消的草稿')
    await tap(page,edit+' '+button('取消编辑'))
    const dialog = 'dialog[aria-label="放弃此次修改？"]'
    await page.wait(`!!document.querySelector('${dialog}')`,'draft confirmation')
    await page.shot('discard')
    await page.click('继续编辑',dialog+' button')
    await page.wait(`!document.querySelector('${dialog}')`,'continue')
    await check(`document.querySelector('${edit} input[aria-label=物品名称]').value==='只用于取消的草稿'`)
    await tap(page,edit+' '+button('取消编辑'))
    await page.click('放弃修改',dialog+' button')
    await page.wait(`!!document.querySelector('${read}')`,'back to detail')
    await pause(220)
    await tap(page,read+' '+button('更多操作'))
    await check(`document.querySelector('.detail-menu').innerText.includes('删除物品')`)
    await key(page,'Escape')
  }))
  await check(`document.querySelector('select[aria-label=资产统计币种]').value==='USD' && !document.querySelector('[aria-label=保修提醒]')`)
  await page.nav('/search')
  await page.fill('input[type=search]','无线耳机')
  await pause(250)
  await check(`document.querySelectorAll('main a[href^="/items/"]').length===2 &&
    document.querySelector('${link(a.id)}').innerText.includes('书房/抽屉') &&
    document.querySelector('${link(b.id)}').innerText.includes('玄关/背包')`)
  await page.shot('twins')
  paths.push(await roundTrip(page,link(b.id),'search',async()=>{
    await check(`document.querySelector('.detail-location').innerText.includes('玄关/背包')`)
  }))
  await page.fill('input[type=search]','通勤 书房')
  await pause(250)
  await check(`document.querySelector('${link(a.id)}').innerText.includes('标签 #通勤')`)
  await page.click('',button('清空'))
  await page.wait(`['常用标签','最近搜索'].every(name=>document.querySelectorAll('section[aria-label="'+name+'"]').length===1)`,'search groups')
  await page.shot('search-sections')
  await page.nav('/categories')
  const fold='main section:first-child button[aria-controls]'
  const parent='main section:first-child > div:first-child > a'
  await tap(page,fold)
  await check(`location.pathname==='/categories' && document.querySelector('${fold}').ariaExpanded==='false'`)
  await tap(page,parent)
  await page.wait(`location.pathname.startsWith('/categories/') && document.querySelectorAll('[data-item-card]').length===4`,'entire parent')
  await page.shot('parent')
  await tap(page,'main header '+button('返回'))
  await page.wait(`document.querySelector('${fold}')?.ariaExpanded==='false'`,'collapse retained')
  await page.shot('collapsed')
  await tap(page,fold)
  await tap(page,`main a[href="/categories/${a.category}"]`)
  await page.wait(`!!document.querySelector('${link(sold.id)}')`,'child category')
  await pause(270)
  paths.push(await roundTrip(page,link(sold.id),'category',async()=>{
    await check(`document.querySelector('.detail-location').innerText.includes('原位置')`)
  }))
  await tap(page,'a.nav-add')
  await page.wait('document.querySelector("button[aria-label=选择分类]")?.innerText.includes("音频设备")','add in context')
  await page.click('取消','dialog[open] header button')
  await page.wait('!document.querySelector("dialog[open]")','clean cancel')
  assert.deepEqual(await snapshot(page),initial,'navigation or cancellation wrote items or outbox')
  await page.nav('/items')
  await page.click('处置','button[role=radio]')
  await page.click('',button('切换为列表视图'))
  await pause(400)
  await check(`['原位置','已售出','出售回收','50.12','亏损','38.88'].every(str=>document.querySelector('[data-layout-view=list]').innerText.includes(str))`)
  const disposition = '.disposition-switch [role=radio]'
  const sizes = []
  for (const width of [375,320]) {
    await page.send('Emulation.setDeviceMetricsOverride',{width,height:width===375?667:568,deviceScaleFactor:1,mobile:true})
    await pause(350)
    const positions = () => page.ev(`[...document.querySelectorAll('${disposition}')].map(el=>{
      const r=el.getBoundingClientRect(), label=document.createRange()
      label.selectNodeContents(el.firstChild)
      const count=el.querySelector('.num'), c=count.getBoundingClientRect(), l=label.getBoundingClientRect()
      return {label:el.firstChild.textContent,count:count.textContent,disabled:el.disabled,
        fits:label.getClientRects().length===1 && l.left>=r.left-1 && l.right<=r.right+1 && l.bottom<=c.top+1 &&
          c.bottom<=r.bottom && r.height>=44 && r.width>=44 && r.right<=innerWidth && r.left>=0,
        rect:[r.x,r.y,r.width,r.height]}
    })`)
    const before = await positions()
    assert.deepEqual(before.map(e=>e.label),['全部','已售出','已退役','已丢弃','其他处置'])
    assert.deepEqual(before.map(e=>e.count),['1','1','0','0','0'])
    assert(before.every((e,i)=>e.fits && e.disabled===(i>1)),JSON.stringify(before))
    await page.shot(width===375?'sold-row':'sold-row-320')
    await tap(page,disposition+':nth-of-type(2)')
    const chosen = disposition+'[aria-checked=true]'
    await check(`document.querySelector('${chosen}').innerText.includes('已售出') &&
      document.querySelectorAll('[data-layout-view=list] > a').length===1 &&
      document.documentElement.scrollWidth<=innerWidth`)
    assert.deepEqual(await positions(),before)
    await page.shot('sold-filter-'+width)
    await page.ev(`document.querySelector('${chosen}').focus()`)
    await key(page,'ArrowRight')
    await check(`document.activeElement.matches('${chosen}') && document.activeElement.innerText.includes('全部')`)
    sizes.push(width)
  }
  return {paths,dispositionWidths:sizes,sameNameDistinctLocations:true,historyAndTags:true,saleAndCurrency:true,expiryUnchanged:true,
    categoryContext:true,editDraftAndQueueUnchanged:true}
}

async function verifyLongAndPhoto(page) {
  await page.send('Emulation.setDeviceMetricsOverride',{width:320,height:568,deviceScaleFactor:1,mobile:true})
  await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]})
  await page.nav('/')
  const cover = await add(page,'便携相机','摄影摄像','camera',{photo:true,containerPath:'书房/防潮箱'})
  const name='超长名称'+longText, path='工作室/器材架/'+longText
  const long = await add(page,name,'电脑设备','laptop',{currency:'USD',purchasePriceCents:123456789,containerPath:path})
  await page.nav('/items/'+long.id)
  assert(await page.ev(`document.querySelector('.detail-heading h2').textContent===${JSON.stringify(name)} &&
    document.querySelector('.item-location').innerText===${JSON.stringify(path)} &&
    document.querySelector('.detail-metrics').innerText.includes('US$') &&
    [...document.querySelectorAll('.detail-heading h2,.item-location,.detail-spec,.detail-metrics')].every(el=>el.scrollWidth<=el.clientWidth+1)
    && document.documentElement.scrollWidth<=innerWidth`))
  await page.shot('long-detail')
  await page.nav('/items/'+cover.id)
  await page.wait(`document.querySelector('.detail-photo img')?.naturalWidth>0`,'local photo')
  const point=await target(page,'.detail-photo',140)
  await page.shot('photo')
  await page.click('',button('查看封面大图'))
  await page.wait(`document.querySelector('dialog[aria-label=物品照片] img')?.naturalWidth>0`,'photo viewer')
  await pause(400)
  await page.shot('photo-view')
  await page.click('完成','dialog[aria-label=物品照片] button')
  await page.wait('!document.querySelector("dialog[open]")','photo dismissal')
  return {photoHeight:point.height,viewerClosed:true,fullNameAndPath:true}
}

async function verifyOverviewSelection(page) {
  await page.send('Emulation.setDeviceMetricsOverride',{width:375,height:667,deviceScaleFactor:1,mobile:true})
  await page.send('Emulation.setTouchEmulationEnabled',{enabled:true})
  await page.nav('/')
  await page.wait('document.body.innerText.includes("还没有物品")','empty overview')
  const laptop = await add(page,'笔记本','电脑设备','laptop',{})
  const tablet = await add(page,'平板','手机与平板','tablet',{})
  const camera = await add(page,'相机','摄影摄像','camera',{photo:true,currency:'USD',purchasePriceCents:9876543219})
  const initial = await snapshot(page)
  const hero = '.overview-asset-card '+button('选择概览展示物品')
  const dialog = 'dialog[open][aria-label="选择概览展示物品"]'
  const options = dialog+' [aria-label="持有中的物品"] button'
  const saved = () => page.ev("JSON.parse(localStorage.getItem('pil.overviewItems'))")
  const display = async names => {
    await page.wait(`!document.querySelector('dialog[open]') &&
      document.querySelector('#overview-selection')?.textContent===${JSON.stringify(names.join('、'))} &&
      document.querySelectorAll('.overview-asset-card .overview-object').length===${names.length} &&
      [...document.querySelectorAll('.overview-object')].every(img=>img.naturalWidth>0)`, 'overview images')
    assert(await page.ev(`document.querySelectorAll('${button('选择概览展示物品')}').length===1 &&
      !document.querySelector('section[aria-label="展示物品"]') && document.documentElement.scrollWidth<=innerWidth`))
    await target(page,hero)
  }

  // Simulate a previous choice that differs from the two newest items.
  await display(['相机','平板'])
  const previous = [tablet.id,laptop.id]
  await page.ev(`localStorage.setItem('pil.overviewItems',JSON.stringify(${JSON.stringify(previous)}))`)
  await page.nav('/')
  await display(['平板','笔记本'])
  await tap(page,hero)
  assert(await page.ev(`document.querySelector('${options}').disabled`))
  await page.shot('overview-picker')
  await tap(page,options+':last-child')
  await tap(page,dialog+' header button:first-of-type')
  await display(['平板','笔记本'])
  assert.deepEqual(await saved(),previous)

  await tap(page,hero)
  await tap(page,options+':last-child')
  await tap(page,dialog+' header button:last-of-type')
  assert.deepEqual(await saved(),[tablet.id])
  await page.nav('/')
  await display(['平板'])
  await tap(page,hero)
  await tap(page,options+':first-child')
  await tap(page,dialog+' header button:last-of-type')
  await display(['平板','相机'])
  assert.deepEqual(await saved(),[tablet.id,camera.id])
  await tap(page,hero)
  await tap(page,dialog+' footer button')
  await display(['相机','平板'])
  assert.equal(await saved(),null)
  assert(await page.ev("document.querySelector('.overview-object').src.startsWith('blob:')"))

  await page.send('Emulation.setDeviceMetricsOverride',{width:320,height:568,deviceScaleFactor:1,mobile:true})
  await page.ev(`(() => {
    const selector=document.querySelector('select[aria-label=资产统计币种]')
    selector.value='USD'; selector.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)
  await page.wait(`document.querySelector('.overview-totals > strong')?.innerText==='US$98,765,432.19'`, 'full USD total')
  await display(['相机','平板'])
  assert(await page.ev(`(() => {
    const text=document.createRange()
    text.selectNodeContents(document.querySelector('.overview-totals > strong'))
    return text.getClientRects().length===1 &&
      text.getBoundingClientRect().right <= document.querySelector('.overview-objects').getBoundingClientRect().left
  })()`))
  await page.shot('overview-photo-small')
  assert.deepEqual(await snapshot(page),initial,'overview choices must not change items or the sync outbox')
  return {previousChoice:true,cancel:true,singleAfterReload:true,orderedPair:true,automatic:true,itemsAndQueueUnchanged:true}
}

const modes = [['light',375],['dark',375],['light',320]]
async function verifyCollection() {
  for (const [theme,width] of modes) {
    const label = theme + width
    if (process.argv.includes('--extra')) continue
    await test(label, async page => {
      const height = width === 320 ? 568 : 667
      await page.send('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:true})
      await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme}]})
      const screens = [], metrics = {}
      await page.send('Emulation.setTouchEmulationEnabled',{enabled:true})
      const shot = async name => {
        await pause(260)
        await page.ev('document.fonts.ready.then(()=>true)')
        await page.shot(label+'-'+name)
        screens.push(name)
        if (checking) await checkScreen(page,name,metrics)
      }
      const route = async (url,name) => { await page.nav(url); await shot(name) }
      await page.nav('/')
      await page.wait('document.body.innerText.includes("还没有物品")','empty')
      await shot('empty')
      const first = await add(page,'无线耳机','音频设备','earbuds',{containerPath:'书房 / 书桌第二层'})
      await route('/','single')
      await route('/categories/'+first.category,'category')
      await page.ev(`document.querySelector('main a[href="/items/${first.id}"]').click()`)
      await page.wait('document.body.innerText.includes("物品详情")','detail')
      await pause(360)
      await shot('detail')
      await add(page,'随身相机','摄影摄像','camera',{containerPath:'书房 / 防潮箱', currency:'USD', purchasePriceCents:25800})
      await add(page,'轻便跑鞋','鞋履','sneakers',{containerPath:'玄关 / 鞋柜',purchasePriceCents:12345,quantity:2})
      await add(page,'工作笔记本','电脑设备','laptop',{containerPath:'书房 / 书架上层',nearExpiry:true,purchasePriceCents:589900})
      await route('/','multi')
      await route('/categories','categories')
      await route('/items','grid')
      await page.click('','button[aria-label="切换为列表视图"]')
      await shot('list')
      await page.fill('input[type=search]','找不到的物品')
      await shot('list-none')
      await page.nav('/search')
      await page.fill('input[type=search]','书房')
      await shot('search')
      await page.fill('input[type=search]','找不到的物品')
      await shot('none')
      await page.fill('input[type=search]',longText)
      await page.ev('document.querySelector("form").requestSubmit()')
      await pause(200)
      await page.click('','button[aria-label="清空"]')
      await shot('history')
      await route('/calendar','calendar')
      await route('/settings','settings')
      if (label==='light320') {
        await route('/settings/categories','manage')
        await route('/settings/tags','tags')
        await route('/settings/icons','icons')
        await route('/items/new','new')
      }
      return {screens,metrics}
    })
  }
  if (checking && !process.argv.includes('--screens-only')) {
    await test('overview-selection',verifyOverviewSelection)
    await test('routes',verifyRoutes)
    await test('long-and-photo',verifyLongAndPhoto)
  }
}

try {
  if (motion) {
    const { verifyVisualMotion } = await import('./visual-motion-cases.mjs')
    await verifyVisualMotion({test, add, modes, snapshot, out:OUT})
  } else {
    await verifyCollection()
  }
  assert.deepEqual(exceptions, [])
  assert.deepEqual(requests, [])
} finally {browser.ws.close()}
