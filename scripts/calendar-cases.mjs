// Run with the project's isolated Edge and Vite: node scripts/verify-short-sheets.mjs --calendar
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

export async function verifyCalendar({ base, send, evaluate, wait, shot, measure, tap, touch, results }) {
  const pass = (name, data = {}) => {
    results.push({ name, ...data, pass: true })
    console.log('PASS', name)
  }
  const click = async (selector, text) => tap(await measure(selector, text, true))
  const button = label => 'button[aria-label="' + label + '"]'
  const create = 'dialog[aria-label="创建事件"]'
  const confirm = 'dialog[aria-label="放弃创建事件？"]'
  const onPage = async path => {
    await wait(`location.pathname === '${path}' && !!document.querySelector('main h1')`)
    await sleep(250)
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Horizontal overflow on ' + path)
  }
  const visit = async path => {
    await send('Page.navigate', { url: base + path })
    await onPage(path)
  }
  const escape = async () => {
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent', { type, key:'Escape', code:'Escape' })
  }
  const back = button('返回概览')
  for (const width of [375, 320]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width === 320 ? 568 : 667, deviceScaleFactor:1, mobile:true })
    for (const [path, title] of [['/settings','设置'], ['/calendar','日历']]) {
      await visit(path)
      assert.equal(await evaluate("document.querySelector('main h1').textContent"), title)
      const entry = await evaluate('[history.state.idx, history.length]')
      assert.equal(entry[0], 0)
      assert.ok(await evaluate(`(() => {
        const r = document.querySelector('${back}').getBoundingClientRect()
        return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth
      })()`))
      await shot(path.slice(1) + '-' + width)
      await click(back)
      await onPage('/')
      assert.deepEqual(await evaluate('[history.state.idx, history.length]'), entry, 'Direct visit should replace')
      const home = await evaluate('[history.state.idx, history.state.key]')
      await click(`main a[href="${path}"]`)
      await onPage(path)
      const pushed = await evaluate('history.length')
      await click(back)
      await onPage('/')
      assert.deepEqual(await evaluate('[history.state.idx, history.state.key]'), home)
      assert.equal(await evaluate('history.length'), pushed)
      pass(title + '直达与站内返回 ' + width)
    }
  }
  // Expose the extra iOS calendar action on this disposable page without a device or native calls.
  await send('Page.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.CapacitorCustomPlatform = {name:'ios'}
    window.Capacitor = {PluginHeaders:[{name:'ItemTools',methods:[]}], nativePromise: async () => ({})}
  ` })
  await visit('/calendar')
  assert.ok(await evaluate("window.Capacitor.getPlatform() === 'ios' && window.Capacitor.isPluginAvailable('ItemTools')"), 'Missing synthetic ItemTools')
  const month = async target => {
    await evaluate(`(() => {
      const el = document.querySelector('input[type=month]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${target}')
      el.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    await wait(`document.querySelector('input[type=month]').value === '${target}'`)
  }
  const selected = async date => assert.equal(await evaluate(
    `document.querySelector('button[aria-pressed=true][aria-label]').ariaLabel`
  ), date)
  await month('2024-01')
  await click(button('2024年1月31日'))
  await click(button('下个月')); await selected('2024年2月29日')
  await click(button('下个月')); await selected('2024年3月31日')
  await click(button('上个月')); await selected('2024年2月29日')
  await month('2025-02'); await selected('2025年2月28日')
  await month('2024-12'); await selected('2024年12月31日')
  await click(button('下个月')); await selected('2025年1月31日')
  await click(button('2025年1月17日'))
  await click(button('上个月')); await selected('2024年12月17日')
  await month('2024-02'); await selected('2024年2月17日')
  pass('跨年、闰年二月、短月后恢复首选日、手选后重置')

  await click('main button','时间线')
  assert.match(await evaluate("document.querySelector('main section h2').textContent"), /2月17日/)
  await evaluate(`import('/src/db/repositories/organizerRepository.ts').then(({organizerRepository}) =>
    organizerRepository.createEvent('L'.repeat(160), '2024-02-17'))`)
  await wait(`!!document.querySelector('${button('添加到系统日历')}')`)
  for (const label of ['添加到系统日历','删除事件']) {
    const point = await measure(button(label))
    assert.ok(point.hit && !point.disabled, label + '不可用')
  }
  const pageWidth = await evaluate('document.documentElement.scrollWidth')
  assert.equal(pageWidth, 320)
  await shot('timeline-long-name')
  await click(button('删除事件'))
  await sleep(250)
  await click('dialog button','取消')
  pass('时间线选中日与长标题的两个操作', {pageWidth})

  const open = async () => {
    await click('main button','＋ 创建事件')
    await wait(`!!document.querySelector('${create} input')`)
    await sleep(360)
    assert.equal(await evaluate(`document.querySelector('${create} [data-date-field]').dataset.dateValue`), '2024-02-17')
  }
  const guard = blocked => wait(`import('/src/services/pwaUpdate.ts').then(m => m.getUpdateManager().getSnapshot().blocked === ${blocked})`)
  await open()
  await escape()
  await wait(`!document.querySelector('${create}')`)
  await open()
  await send('Input.insertText', { text: '保留这份草稿' })
  const draftIntact = `document.querySelector('${create} input')?.value === '保留这份草稿'`
  await wait(draftIntact)
  await guard(true)
  for (const action of ['遮罩', '下滑', 'Escape']) {
    if (action === '遮罩') {
      await touch('touchStart', 60, 40)
      await touch('touchEnd')
    } else if (action === '下滑') {
      const {x,y} = await measure(create + ' [data-sheet-grip]')
      await touch('touchStart',x,y)
      for (let i=1; i<=7; i++) { await touch('touchMove', x, y+i*16); await sleep(20) }
      await touch('touchEnd')
    } else await escape()
    await wait(`!!document.querySelector('${confirm}')`)
    await guard(true)
    await sleep(360)
    if (action === '下滑') await shot('draft-confirm')
    await click(confirm + ' button','继续编辑')
    await wait(draftIntact)
    assert.equal(await evaluate(`document.querySelector('${create} [data-date-field]').dataset.dateValue`), '2024-02-17')
    pass(action + '后恢复草稿')
  }
  await escape()
  await sleep(280)
  await click(confirm + ' button','放弃草稿')
  await wait("!document.querySelector('dialog[open]')")
  await guard(false)
  assert.equal(await evaluate(`import('/src/db/db.ts').then(async ({db}) =>
    (await db.items.toArray()).filter(x => x.recordKind === 'calendarEvent').length)`), 1)
  pass('空白退出与主动放弃均不创建事件')
}
