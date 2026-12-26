// Vite :5173 + project-local Edge :9222. AI responses are intercepted; no model calls.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

const CDP = process.env.AI_VERIFY_CDP ?? 'http://127.0.0.1:9222'
const APP = process.env.AI_VERIFY_APP_URL ?? 'http://127.0.0.1:5173'
const OUT = process.env.AI_VERIFY_OUTPUT ?? '.tmp/browser-verification/recognition'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const results = [], exceptions = [], requests = [], held = []
let replyMode = 'success'
let candidateOverride = null
class Session {
  id = 0
  pending = new Map()
  constructor(ws) {
    this.ws = ws
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      this.pending.get(message.id)?.(message)
      this.pending.delete(message.id)
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails)
      if (message.method === 'Fetch.requestPaused') {
        const { requestId, request } = message.params
        const input = JSON.parse(request.postData)
        requests.push(input)
        if (replyMode === 'hold') { held.push(requestId); return }
        const candidate = { name: 'AI 测试耳机', categoryName: input.categoryNames[0], note: '模型建议的备注', priceText: '199.90', purchaseDate: '2026-01-15', purchasePlatform: 'jd', warnings: ['模拟结果，仅用于验证交互'] }
        const body = replyMode === 'quota' ? { error: 'ai-quota-exhausted' } : { candidate: candidateOverride ?? candidate }
        void this.fulfill(requestId, replyMode === 'quota' ? 429 : 200, body)
      }
    })
  }
  async send(method, params = {}) {
    const id = ++this.id
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 15000)
      this.pending.set(id, message => { clearTimeout(timer); resolve(message) })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
    if (response.error) throw new Error(JSON.stringify(response.error))
    return response.result
  }
  fulfill(requestId, status, body) {
    return this.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') }).catch(() => {})
  }
  async ev(expression) {
    const reply = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (reply.exceptionDetails) throw new Error(JSON.stringify(reply.exceptionDetails))
    return reply.result.value
  }
  async until(expression) {
    for (let i = 0; i < 80; i++) { if (await this.ev(expression)) return; await sleep(100) }
    throw new Error(`Timed out waiting for ${expression}`)
  }
  async click(selector, text = '') {
    const point = await this.ev(`(() => {
      const target=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));
      if(!target) throw Error('Missing ${selector}');
      target.scrollIntoView({block:'center'}); const r=target.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`)
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
  }
  async check(name, expression) {
    assert.equal(await this.ev(expression), true, name)
    results.push(name); console.log(`PASS ${name}`)
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(`${OUT}/${name}.png`, Buffer.from(data, 'base64'))
  }
  async files(count = 1, expected = 1, marker = 0) {
    await this.ev(`(async()=>{
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=400;
      const c=canvas.getContext('2d'),files=new DataTransfer();
      for(let i=0;i<${count};i++){
        c.fillStyle='#fff';c.fillRect(0,0,640,400);c.fillStyle='#333';c.font='28px sans-serif';
        c.fillText('交互测试订单 '+(${marker}+i),30,70);c.fillText('耳机  ¥199.90',30,140);c.fillText('2026-01-15',30,210);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        files.items.add(new File([blob],'test-order-'+i+'.png',{type:'image/png'}));
      }
      const input=document.querySelector('[data-ai-file="album"]');input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    })()`)
    await this.until(`document.querySelectorAll('section[aria-label="待识别图片"] img').length===${expected} && ![...document.querySelectorAll('[role="status"]')].some(e=>e.textContent.includes('准备图片'))`)
  }
  async file() { await this.files() }
}
async function connect(url) {
  const ws = new WebSocket(url)
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }) })
  return new Session(ws)
}

await mkdir(OUT, { recursive: true })
const version = await (await fetch(`${CDP}/json/version`)).json()
const browser = await connect(version.webSocketDebuggerUrl)
const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true })
let page
try {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId })
  const target = (await (await fetch(`${CDP}/json/list`)).json()).find(target => target.id === targetId)
  page = await connect(target.webSocketDebuggerUrl)
  await page.send('Page.enable'); await page.send('Runtime.enable')
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.send('Fetch.enable', { patterns: [{ urlPattern: `${APP}/api/ai/recognize`, requestStage: 'Request' }] })
  await page.send('Page.navigate', { url: `${APP}/items/new` })
  await page.until(`!!document.querySelector('[data-ai-entry]')`)
  await page.click('input[aria-label="物品名称"]')
  await page.send('Input.insertText', { text: '手工填写的名称' })
  await page.click('textarea')
  await page.send('Input.insertText', { text: '手工保留的备注' })
  await page.click('[data-ai-entry]')
  await page.until(`!!document.querySelector('dialog[aria-label="AI 辅助录入"]')`)
  await sleep(400)
  await page.check('Opens a focused recognition sheet with camera capture', `document.activeElement.matches('[aria-label="关闭 AI 识别"]') && document.querySelector('[data-ai-file="camera"]').getAttribute('capture')==='environment'`)
  await page.ev(`window.aiSizeObserved=false;window.aiSizeObserver=new MutationObserver(()=>{
    const panel=document.querySelector('dialog[aria-label="AI 辅助录入"] .modal-sheet-panel');
    const animation=panel.getAnimations().find(value=>value.effect?.getKeyframes().some(frame=>frame.height));
    if(animation){animation.currentTime=100;animation.pause();window.aiSizeObserved=true;window.aiSizeObserver.disconnect()}
  });aiSizeObserver.observe(document.querySelector('dialog[aria-label="AI 辅助录入"] .modal-sheet'),{attributes:true,attributeFilter:['data-size']})`)
  await page.file()
  await page.until(`aiSizeObserved`)
  await page.click('button[aria-label="关闭 AI 识别"]')
  await page.check('Closing during a height change freezes the visible sheet height', `(()=>{const panel=document.querySelector('dialog[aria-label="AI 辅助录入"] .modal-sheet-panel');return panel.closest('.modal-sheet').dataset.state==='closing' && parseFloat(panel.style.height)>0 && !panel.getAnimations().some(animation=>animation.effect?.getKeyframes().some(frame=>frame.height))})()`)
  await page.until(`!document.querySelector('dialog[aria-label="AI 辅助录入"]')`)
  await page.click('[data-ai-entry]'); await sleep(400)
  await page.check('Reopening releases the temporary height and resets the image', `(()=>{const panel=document.querySelector('dialog[aria-label="AI 辅助录入"] .modal-sheet-panel');return panel.style.height==='' && panel.closest('.modal-sheet').dataset.size==='content' && !document.querySelector('img[alt="待识别图片预览"]')})()`)
  await page.file()
  await page.click('dialog button', '开始识别')
  await page.until(`document.querySelector('dialog [role="alert"]')?.textContent.includes('配对')`)
  assert.equal(requests.length, 0)
  results.push('Unpaired device sends no image')
  await page.ev(`(async()=>{
    const {syncRepository}=await import('/src/db/repositories/syncRepository.ts');
    await syncRepository.initCredentials('test-recognition-secret-test-recognition-secret','test-ai',{enabled:false});
  })()`)
  await page.click('dialog button', '订单截图')
  await page.click('dialog button', '开始识别')
  await page.until(`!!document.querySelector('section[aria-label="识别结果"]')`)
  assert.ok(requests[0].image.startsWith('data:image/jpeg;base64,/9j/'))
  assert.ok(Buffer.from(requests[0].image.split(',')[1], 'base64').length <= 400 * 1024)
  await page.check('Existing name and note stay unchecked; new purchase fields are selected', `(() => {
    return !document.querySelector('[data-ai-field="name"] input').checked
      && !document.querySelector('[data-ai-field="note"] input').checked
      && document.querySelector('[data-ai-field="priceText"] input').checked;
  })()`)
  await page.check('Selection uses named native checkboxes with large labels and matching marks', `(() => {
    const boxes = [...document.querySelectorAll('[data-ai-field] input[type="checkbox"]')]
    return boxes.length >= 3 && boxes.every(box => {
      const r = box.labels[0].getBoundingClientRect()
      return r.width >= 44 && r.height >= 44 && box.ariaLabel.startsWith('填入') &&
        getComputedStyle(box).borderRadius === '50%' && (getComputedStyle(box.nextElementSibling).display !== 'none') === box.checked
    })
  })()`)
  await page.shot('01-candidate-selection')
  await page.click('dialog button', '填入表单')
  await page.until(`!document.querySelector('dialog[aria-label="AI 辅助录入"]')`)
  await page.check('Apply preserves existing fields and fills selected price/date', `document.querySelector('input[aria-label="物品名称"]').value==='手工填写的名称'
    && document.querySelector('textarea').value==='手工保留的备注'
    && document.querySelector('[data-date-field="购买日期"]').dataset.dateValue==='2026-01-15'
    && [...document.querySelectorAll('input[placeholder="0.00"]')].some(input=>input.value==='199.90')
    && document.activeElement.hasAttribute('data-ai-entry')`)
  await page.check('AI apply does not save any item', `(async()=>{const {db}=await import('/src/db/db.ts');return await db.items.count()===0})()`)
  await page.click('[data-ai-entry]'); await sleep(400)
  await page.check('Album allows multiple selection', `document.querySelector('[data-ai-file="album"]').multiple`)
  const requestsBeforeMulti = requests.length
  await page.files(2, 2, 10)
  const initialImages = await page.ev(`[...document.querySelectorAll('section[aria-label="待识别图片"] img')].map(img=>img.src)`)
  await page.check('Two images stay in the open sheet with no automatic upload', `!!document.querySelector('dialog[aria-label="AI 辅助录入"]') && document.querySelector('[data-ai-content]').textContent.includes('已选择 2 / 4 张')`)
  assert.equal(requests.length, requestsBeforeMulti)
  await page.ev(`(async()=>{const canvas=document.createElement('canvas');canvas.width=80;canvas.height=60;const c=canvas.getContext('2d');c.fillStyle='blue';c.fillRect(0,0,80,60);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const files=new DataTransfer();files.items.add(new File([blob],'valid.png',{type:'image/png'}));files.items.add(new File([new Uint8Array(15*1024*1024+1)],'too-large.jpg',{type:'image/jpeg'}));const input=document.querySelector('[data-ai-file="album"]');input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await page.until(`document.querySelectorAll('section[aria-label="待识别图片"] img').length===3 && document.querySelector('dialog [role="alert"]')?.textContent.includes('第 2 张')`)
  const appendedImages = await page.ev(`[...document.querySelectorAll('section[aria-label="待识别图片"] img')].map(img=>img.src)`)
  assert.deepEqual(appendedImages.slice(0, 2), initialImages)
  results.push('A mixed valid and invalid addition keeps existing images and adds the valid one')
  await page.files(1, 4, 25)
  const fullImages = await page.ev(`[...document.querySelectorAll('section[aria-label="待识别图片"] img')].map(img=>img.src)`)
  await page.check('Four selected images disable further additions', `document.querySelector('[data-ai-content]').textContent.includes('已选择 4 / 4 张') && [...document.querySelectorAll('dialog button')].find(button=>button.textContent==='继续添加图片').disabled`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, deviceScaleFactor: 1, mobile: true })
  await page.check('Multi-image selection and its action fit a small screen', `(()=>{const p=document.querySelector('dialog .modal-sheet-panel'),f=document.querySelector('[data-ai-actions]'),r=f.getBoundingClientRect();return p.scrollWidth<=p.clientWidth&&r.top>=0&&r.bottom<=innerHeight+1})()`)
  await page.shot('00-multiple-images-small-screen')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await page.files(2, 4, 30)
  await page.until(`document.querySelector('dialog [role="alert"]')?.textContent.includes('最多选择 4 张')`)
  assert.deepEqual(await page.ev(`[...document.querySelectorAll('section[aria-label="待识别图片"] img')].map(img=>img.src)`), fullImages)
  results.push('An over-limit selection preserves all existing images')
  await page.click('button[aria-label="移除第 2 张图片"]')
  await page.until(`document.querySelectorAll('section[aria-label="待识别图片"] img').length===3`)
  await page.click('button[aria-label="移除第 3 张图片"]')
  await page.until(`document.querySelectorAll('section[aria-label="待识别图片"] img').length===2`)
  const selectedImages = await page.ev(`[...document.querySelectorAll('section[aria-label="待识别图片"] img')].map(img=>img.src)`)
  assert.deepEqual(selectedImages, [appendedImages[0], appendedImages[2]])
  await page.click('dialog button', '订单截图')
  await page.click('dialog button', '开始识别')
  await page.until(`!!document.querySelector('section[aria-label="识别结果"]')`)
  assert.equal(requests.length, requestsBeforeMulti + 1)
  assert.deepEqual(requests.at(-1).images, selectedImages)
  assert.equal(requests.at(-1).mode, 'order')
  results.push('Combined config and payment images are sent in one order recognition request')
  await page.click('dialog button[aria-label="关闭 AI 识别"]')
  await page.until(`!document.querySelector('dialog[aria-label="AI 辅助录入"]')`)
  await page.click('[data-ai-entry]'); await sleep(400); await page.file()
  replyMode = 'quota'
  await page.click('dialog button', '开始识别')
  await page.until(`document.querySelector('dialog [role="alert"]')?.textContent.includes('额度')`)
  await page.check('Quota failure retains preview and the existing form', `!!document.querySelector('img[alt="待识别图片预览"]') && document.querySelector('input[aria-label="物品名称"]').value==='手工填写的名称'`)
  replyMode = 'hold'
  await page.click('dialog button', '开始识别')
  await page.until(`document.querySelector('dialog [role="status"]')?.textContent.includes('识别')`)
  await page.click('dialog button', '取消识别')
  for (const requestId of held.splice(0)) await page.fulfill(requestId, 200, { candidate: { name: '迟来的结果', warnings: [] } })
  await sleep(250)
  await page.check('Cancelled request cannot insert a late result', `!document.querySelector('section[aria-label="识别结果"]') && !!document.querySelector('img[alt="待识别图片预览"]') && !document.querySelector('dialog [role="status"]')`)
  await page.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 568, deviceScaleFactor: 1, mobile: true })
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await page.ev('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
  await page.check('Recognition fits a short mobile viewport', `(()=>{const p=document.querySelector('dialog .modal-sheet-panel'),r=p.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1&&p.scrollWidth<=p.clientWidth})()`)
  await page.shot('02-short-screen-dark')
  await page.click('dialog button[aria-label="关闭 AI 识别"]')
  await page.until(`!document.querySelector('dialog[aria-label="AI 辅助录入"]')`)
  await page.click('header button', '保存')
  await page.until(`location.pathname==='/items' && document.querySelector('main')?.innerText.includes('手工填写的名称')`)
  await page.check('Only explicit Save persists the reviewed values', `(async()=>{
    const {db}=await import('/src/db/db.ts');const items=await db.items.toArray();
    return items.length===1&&items[0].name==='手工填写的名称'&&items[0].note==='手工保留的备注'&&items[0].purchasePlatform==='jd'&&items[0].purchasePriceCents===19990&&items[0].purchaseDate==='2026-01-15';
  })()`)
  const businessBefore = await page.ev(`(async()=>{const {db}=await import('/src/db/db.ts');return JSON.stringify({items:await db.items.toArray(),outbox:await db.syncQueue.toArray()})})()`)
  replyMode = 'success'
  await page.send('Page.navigate', { url: `${APP}/items/new` })
  await page.until(`!!document.querySelector('[data-ai-entry]')`)
  await page.click('[data-ai-entry]'); await sleep(400); await page.file(); await sleep(300)
  const visibleActions = `(()=>{const footer=document.querySelector('[data-ai-actions]'),r=footer.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1&&[...footer.querySelectorAll('button')].every(b=>{const q=b.getBoundingClientRect();return q.width>=44&&q.height>=44&&q.top>=0&&q.bottom<=innerHeight+1})})()`
  await page.check('Start remains visible on a short screen without scrolling', visibleActions)
  await page.click('dialog button', '订单截图')
  candidateOverride = { name: '有效商品', categoryName: null, note: '有效描述', priceText: '199.90', purchaseDate: '2026-02-30', purchasePlatform: 'jd', warnings: [] }
  await page.click('[data-ai-actions] button', '开始识别')
  await page.until(`!!document.querySelector('section[aria-label="识别结果"]')`)
  await page.check('Result completion focuses and reveals the heading on a short screen', `(()=>{const h=document.querySelector('section[aria-label="识别结果"] h3'),r=h.getBoundingClientRect(),body=document.querySelector('[data-ai-content]').getBoundingClientRect();return document.activeElement===h&&r.top>=body.top-1&&r.bottom<=body.bottom})()`)
  await page.check('Apply and retry remain visible after results arrive', visibleActions)
  await page.check('One malformed date keeps useful fields with a warning', `document.querySelector('#ai-name').value==='有效商品' && document.querySelector('#ai-priceText').value==='199.90' && document.querySelector('[data-date-field="识别购买日期"]').dataset.dateValue==='' && document.querySelector('section[aria-label="识别结果"]').textContent.includes('购买日期格式有误')`)
  await page.shot('03-short-result-actions')
  candidateOverride = { categoryName: '没有匹配的分类', warnings: [] }
  await page.click('[data-ai-actions] button', '重新识别')
  await page.until(`document.querySelector('section[aria-label="识别结果"]')?.textContent.includes('没有匹配的分类')`)
  await page.check('A category-only result offers an enabled category picker and clear next step', `!document.querySelector('#ai-categoryName').disabled && document.querySelector('[data-ai-actions]').textContent.includes('请勾选或补充')`)
  const categorySheet = 'dialog[open][aria-label="分类"]'
  const sourceSheet = 'dialog[open][aria-label="购买来源"]'
  await page.click('#ai-categoryName')
  await page.until(`!!document.querySelector('${categorySheet} .category-options img')`)
  await sleep(400)
  await page.click(categorySheet + ' .category-options button', '数码与电子')
  await page.click(categorySheet + ' [aria-label="子分类"] button', '音频设备')
  await page.click(categorySheet + ' header button', '完成')
  await page.until(`!document.querySelector('${categorySheet}')`)
  await page.click('#ai-purchasePlatform')
  await page.until(`!!document.querySelector('${sourceSheet} .purchase-options')`)
  await sleep(400)
  await page.click(sourceSheet + ' .purchase-options button', '闲鱼')
  await page.click(sourceSheet + ' header button', '完成')
  await page.until(`!document.querySelector('${sourceSheet}')`)
  await page.check('Nested category and source selections stay in the recognition review until applied', `
    document.querySelector('#ai-categoryName').textContent.includes('音频设备') &&
    document.querySelector('#ai-purchasePlatform').textContent.includes('闲鱼') &&
    document.querySelector('[data-ai-field="purchasePlatform"] input').checked &&
    !document.querySelector('button[aria-label="选择购买来源"]').textContent.includes('闲鱼')`)
  await page.check('Choosing an existing category enables Apply', `document.querySelector('[data-ai-field="categoryName"] input').checked && ![...document.querySelectorAll('[data-ai-actions] button')].find(b=>b.textContent==='填入表单').disabled`)
  await page.click('#ai-name'); await page.send('Input.insertText', { text: '核对后的名称' })
  await page.check('Inline corrections are selected without saving business data', `document.querySelector('#ai-name').value==='核对后的名称' && document.querySelector('[data-ai-field="name"] input').checked`)
  await page.click('#ai-priceText'); await page.send('Input.insertText', { text: '1.234' })
  await page.click('[data-ai-actions] button', '填入表单')
  await page.until(`document.querySelector('dialog [role="alert"]')?.textContent.includes('金额最多两位小数')`)
  await page.check('An invalid manual amount blocks apply without dropping the other corrections', `document.querySelector('#ai-name').value==='核对后的名称' && document.querySelector('#ai-priceText').value==='1.234' && document.querySelector('input[aria-label="物品名称"]').value===''`)
  await page.ev(`(()=>{const input=document.querySelector('#ai-priceText');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  await page.click('button[aria-label="选择识别购买日期"]')
  await page.until(`!!document.querySelector('dialog[aria-label="识别购买日期"]')`)
  await sleep(400)
  await page.ev(`(()=>{for(const [label,value] of [['年','2026'],['月','1'],['日','15']]){const select=document.querySelector('[data-date-picker] select[aria-label="'+label+'"]');select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}))}})()`)
  await page.click('dialog[aria-label="识别购买日期"] button', '确定')
  await page.until(`!document.querySelector('dialog[aria-label="识别购买日期"]')`)
  await page.check('The existing date picker edits and selects a missing date in the result', `document.querySelector('[data-date-field="识别购买日期"]').dataset.dateValue==='2026-01-15' && document.querySelector('[data-ai-field="purchaseDate"] input').checked`)
  await page.shot('04-correct-category')
  await page.click('[data-ai-actions] button', '填入表单')
  await page.until(`!document.querySelector('dialog[aria-label="AI 辅助录入"]')`)
  await page.check('Corrected values are applied only to the current draft', `document.querySelector('input[aria-label="物品名称"]').value==='核对后的名称' && document.querySelector('button[aria-label="选择购买来源"]').textContent.includes('闲鱼')`)
  await page.click('[data-ai-entry]'); await sleep(400); await page.file()
  const requestsBeforeReplacement = requests.length
  await page.ev(`(()=>{const files=new DataTransfer();files.items.add(new File([new Uint8Array(15*1024*1024+1)],'too-large.jpg',{type:'image/jpeg'}));const input=document.querySelector('[data-ai-file="album"]');input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await page.until(`document.querySelector('dialog [role="alert"]')?.textContent.includes('15 MB')`)
  await page.check('A failed addition preserves the existing image and recognition remains available', `!!document.querySelector('img[alt="待识别图片预览"]') && ![...document.querySelectorAll('[data-ai-actions] button')].find(b=>b.textContent==='开始识别').disabled`)
  assert.equal(requests.length, requestsBeforeReplacement)
  await page.ev(`(async()=>{const canvas=document.createElement('canvas');canvas.width=1170;canvas.height=10000;const c=canvas.getContext('2d');c.fillStyle='red';c.fillRect(0,0,1170,4000);c.fillStyle='lime';c.fillRect(0,4000,1170,2000);c.fillStyle='blue';c.fillRect(0,6000,1170,4000);const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));const files=new DataTransfer();files.items.add(new File([blob],'long-order.png',{type:'image/png'}));const input=document.querySelector('[data-ai-file="album"]');input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await page.until(`!!document.querySelector('section[aria-label="裁剪识别区域"]') && !document.querySelector('dialog [role="status"]')`)
  await page.check('Long screenshots require a local region selection before upload', `document.querySelector('[data-ai-content]').textContent.includes('这是一张长截图') && ![...document.querySelectorAll('[data-ai-actions] button')].some(b=>b.textContent==='开始识别')`)
  assert.equal(requests.length, requestsBeforeReplacement)
  await page.check('Crop controls are revealed on opening', `(()=>{const h=document.querySelector('section[aria-label="裁剪识别区域"] h3'),r=h.getBoundingClientRect(),body=document.querySelector('[data-ai-content]').getBoundingClientRect();return document.activeElement===h&&r.top>=body.top-1&&r.bottom<=body.bottom})()`)
  await page.ev(`(()=>{const input=document.querySelector('input[aria-label="裁剪下边界"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'100');input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  await page.click('[data-ai-actions] button', '使用此区域')
  await page.until(`document.querySelector('dialog [role="alert"]')?.textContent.includes('选区仍然过长')`)
  await page.check('An overlong region has a visible error and can be corrected without uploading', `!!document.querySelector('section[aria-label="裁剪识别区域"]') && !document.querySelector('img[alt="待识别图片预览"]')`)
  await page.ev(`(()=>{for(const [label,value] of [['裁剪下边界','60'],['裁剪上边界','40']]){const input=document.querySelector('input[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))}})()`)
  await page.check('Crop guides follow the two percentages without framing the sides', `(() => {
    const selection = document.querySelector('.crop-selection')
    const photo = document.querySelector('img[alt="裁剪区域预览"]').getBoundingClientRect()
    const region = selection.getBoundingClientRect()
    return photo.height > 0 && Math.abs(region.top - photo.top - photo.height * .4) < 1 &&
      Math.abs(region.bottom - photo.top - photo.height * .6) < 1 &&
      getComputedStyle(selection).borderWidth === '0px' &&
      ['::before','::after'].every(pseudo => parseFloat(getComputedStyle(selection, pseudo).height) > 0) &&
      document.querySelector('[aria-label="裁剪上边界"]').ariaValueText === '40%' &&
      document.querySelector('[aria-label="裁剪下边界"]').ariaValueText === '60%'
  })()`)
  await page.shot('05-local-crop')
  await page.click('[data-ai-actions] button', '使用此区域')
  await page.until(`!!document.querySelector('img[alt="待识别图片 2 预览"]') && !document.querySelector('dialog [role="status"]')`)
  await page.check('Crop keeps the first image and uses original pixels for the second', `(()=>{const img=document.querySelector('img[alt="待识别图片 2 预览"]');return !!document.querySelector('img[alt="待识别图片 1 预览"]')&&img.naturalWidth===936&&img.naturalHeight===1600})()`)
  await page.check('Cropped preview contains only the chosen region', `(()=>{const img=document.querySelector('img[alt="待识别图片 2 预览"]'),c=document.createElement('canvas');c.width=1;c.height=1;const x=c.getContext('2d');x.drawImage(img,0,0,1,1);const [r,g,b]=x.getImageData(0,0,1,1).data;return g>240&&r<15&&b<15})()`)
  await page.check('Crop confirmation still leaves recognition explicit and visible', visibleActions)
  assert.equal(requests.length, requestsBeforeReplacement)
  await page.shot('06-cropped-preview')
  await page.ev(`(async()=>{const canvas=document.createElement('canvas');canvas.width=160;canvas.height=1000;const c=canvas.getContext('2d');c.fillStyle='navy';c.fillRect(0,0,160,1000);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const files=new DataTransfer();for(let i=0;i<2;i++)files.items.add(new File([blob],'long-'+i+'.png',{type:'image/png'}));const input=document.querySelector('[data-ai-file="album"]');input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await page.until(`document.querySelector('section[aria-label="裁剪识别区域"] h3')?.textContent.includes('第 3 张') && !document.querySelector('dialog [role="status"]')`)
  await page.click('[data-ai-actions] button', '使用此区域')
  await page.until(`document.querySelector('section[aria-label="裁剪识别区域"] h3')?.textContent.includes('第 4 张') && !document.querySelector('dialog [role="status"]')`)
  await page.click('[data-ai-actions] button', '使用此区域')
  await page.until(`document.querySelectorAll('section[aria-label="待识别图片"] img').length===4 && !document.querySelector('dialog [role="status"]')`)
  await page.check('Two long screenshots are cropped one after another without losing earlier images', `document.querySelector('[data-ai-content]').textContent.includes('已选择 4 / 4 张') && !document.querySelector('[data-ai-content]').textContent.includes('待裁剪')`)
  assert.equal(requests.length, requestsBeforeReplacement)
  await page.click('button[aria-label="移除第 4 张图片"]')
  await page.click('button[aria-label="移除第 3 张图片"]')
  candidateOverride = { name: '照片商品', note: '可靠外观', priceText: '¥199', purchaseDate: 'invalid', purchasePlatform: {}, warnings: [] }
  await page.click('dialog button', '物品照片')
  await page.click('[data-ai-actions] button', '开始识别')
  await page.until(`!!document.querySelector('section[aria-label="识别结果"]')`)
  await page.check('Photo ignores malformed irrelevant purchase fields and hides order inputs', `document.querySelector('#ai-name').value==='照片商品' && !document.querySelector('#ai-priceText') && !document.querySelector('dialog [role="alert"]')`)
  assert.equal(requests.at(-1).mode, 'photo')
  for (const [width,height,theme] of [[390,844,'light'],[320,568,'dark'],[1280,900,'light']]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
    await sleep(150)
    await page.check(`Actions fit ${width}×${height} ${theme}`, visibleActions)
    await page.check(`No horizontal overflow at ${width}px`, `(()=>{const p=document.querySelector('dialog .modal-sheet-panel');return p.scrollWidth<=p.clientWidth&&document.querySelector('[data-ai-content]').scrollWidth<=document.querySelector('[data-ai-content]').clientWidth})()`)
    await page.shot(`07-result-${width}-${theme}`)
  }
  await page.click('dialog button[aria-label="关闭 AI 识别"]')
  await page.until(`!document.querySelector('dialog[aria-label="AI 辅助录入"]')`)
  assert.equal(await page.ev(`(async()=>{const {db}=await import('/src/db/db.ts');return JSON.stringify({items:await db.items.toArray(),outbox:await db.syncQueue.toArray()})})()`), businessBefore)
  results.push('Additional recognition and draft corrections preserve saved items and outbox')
  assert.deepEqual(exceptions, [])
  console.log(`PASS ${results.length} recognition checks; no model calls, no runtime exceptions`)
} catch (error) {
  await page?.shot('failure').catch(() => {})
  throw error
} finally {
  await writeFile(`${OUT}/results.json`, JSON.stringify({ results, requests: requests.map(input => ({ mode: input.mode, imageLengths: (input.images ?? [input.image]).map(image => image.length), categories: input.categoryNames.length })), exceptions }, null, 2))
  await browser.send('Target.disposeBrowserContext', { browserContextId })
  page?.ws.close(); browser.ws.close()
}
