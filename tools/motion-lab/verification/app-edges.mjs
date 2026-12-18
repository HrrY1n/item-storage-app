import { openItemList, openDetail } from '../src/scenarios/lib.mjs'
import { holdItem, itemTitle, releaseItem } from '../src/scenarios/item-query.mjs'
import { sheetGrip, traceTouch } from '../src/scenarios/sheet-input.mjs'

const panel = '.modal-sheet-panel'
const atRest = `!!document.querySelector('dialog[open]') &&
  !document.querySelector('[data-dragging=true],[data-rebounding=true]') &&
  Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('${panel}')).transform).m42) < 1`

export function matchesItem(actual, item, other) {
  return actual.path === '/items/' + item.id && actual.name === item.name &&
    actual.note === item.note && !actual.text.includes(other.name) && !actual.text.includes(other.note)
}

async function lateRead(page, check) {
  const [first, second] = await openItemList(page, { count: 2, prefix: '定向查询' })
  const a = { id: first, name: '合成物品 A 蓝杯', note: 'A 专属备注 青蓝' }
  const b = { id: second, name: '合成物品 B 橙灯', note: 'B 专属备注 琥珀' }
  check('两个合成身份独立', first && second && first !== second, { a, b })
  await page.ev(`(async () => {
    const { db } = await import('/src/db/db.ts')
    for (const {id,name,note} of ${JSON.stringify([a,b])}) {
      if (await db.items.update(id, {name,note}) !== 1) throw Error('Missing synthetic item')
    }
  })()`)
  const link = id => `[data-layout-id="${id}"] a[href="/items/${id}"]`
  for (const item of [a, b])
    await page.until(`document.querySelector('${link(item.id)}')?.textContent.includes('${item.name}')`)
  await holdItem(page, first)
  await page.click(link(first))
  await page.until(`window.itemGate.requests.length && !!document.querySelector('dialog [role=status]')`)
  check('A 等待期间有占位且未提交详情', await page.ev(`location.pathname === '/items/${first}' &&
    !document.querySelector('${itemTitle}') && document.body.style.overflow === 'hidden'`))
  await page.pressEscape()
  await page.until(`!document.querySelector('dialog[open]')`)
  check('关闭未完成查询后回到原列表并解除滚动锁', await page.ev(`location.pathname === '/items' &&
    document.body.style.overflow === '' && !!document.querySelector('${link(second)}')`))
  await page.click(link(second))
  await page.until(`document.querySelector('${itemTitle}')?.textContent === '${b.name}' &&
    !document.querySelector('dialog [role=status]')`)
  await page.waitAnimationsIdle()
  const read = `(() => {
    const dialog = document.querySelector('dialog[open]')
    return { path: location.pathname, name: dialog?.querySelector('.detail-heading h2')?.innerText,
      note: dialog?.querySelector('p.whitespace-pre-wrap')?.innerText, text: dialog?.innerText ?? '' }
  })()`
  const previous = await page.ev(read)
  check('放行 A 前核实 B 的路径、物品名称和备注', matchesItem(previous, b, a), previous)
  await page.ev(`window.wrongItem = []
    window.identityWatch = new MutationObserver(() => {
      const item = ${read}
      if (item.name !== '${b.name}' || item.note !== '${b.note}' || item.text.includes('${a.name}'))
        window.wrongItem.push(item.name)
    })
    window.identityWatch.observe(document.body, {childList:true, characterData:true, subtree:true})
    true`)
  const released = await releaseItem(page)
  check('已实际交付被拦截的 A 查询结果', released.items.length > 0 &&
    released.items.every(item => item.id === first && item.name === a.name), released)
  await page.ev('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
  await page.waitAnimationsIdle()
  const current = await page.ev(read)
  const mismatches = await page.ev('window.identityWatch.disconnect(); window.wrongItem')
  check('A 返回后仍显示 B 的 h2 和备注，期间未切换身份',
    matchesItem(current, b, a) && mismatches.length === 0, { current, mismatches })
}

async function resizeAndCancel(page, check) {
  const ids = await openItemList(page)
  await page.ev(`import('/src/db/db.ts').then(({db}) => db.items.bulkUpdate(
    ${JSON.stringify(ids)}.map(key => ({key, changes:{note:'可滚动的合成内容\\n'.repeat(120)}}))))`)
  await openDetail(page)
  await page.until(`document.querySelector('${panel}').scrollHeight > document.querySelector('${panel}').clientHeight + 100`)
  for (const [width, height] of [[390,844],[320,568],[844,390],[390,650],[390,420],[390,844]]) {
    await page.setViewport({ width, height })
    await page.until(`innerWidth === ${width} && innerHeight === ${height}`)
    await page.waitAnimationsIdle()
    const r = await page.ev(`(() => {
      const p = document.querySelector('${panel}')
      return { ...p.getBoundingClientRect().toJSON(), ty: new DOMMatrixReadOnly(getComputedStyle(p).transform).m42,
        outer: p.closest('dialog').scrollTop, scroll: p.scrollHeight, client: p.clientHeight }
    })()`)
    check(`长内容适配 ${width}×${height}`, r.top >= -1 && r.bottom <= height+1 && r.left >= -1 &&
      r.right <= width+1 && r.scroll > r.client && r.outer === 0 && Math.abs(r.ty) < 1, r)
  }
  check('仅面板内部滚动', await page.ev(`(() => {
    const p = document.querySelector('${panel}')
    p.scrollTop = 240
    return p.scrollTop >= 230 && p.closest('dialog').scrollTop === 0
  })()`))
  await page.ev(`document.querySelector('${panel}').scrollTop = 0`)
  const { from } = await sheetGrip(page)
  const horizontal = await traceTouch(page, { from, steps: [[140,20,70]], holdMs: 120 }, drag => page.dispatchTouchDrag(drag))
  await page.waitAnimationsIdle()
  check('斜向移动未接管为下拉手势', horizontal.events.some(e => e.type === 'touchmove' && e.trusted &&
    e.x - from[0] > 120 && e.y - from[1] > 10) && horizontal.events.every(e => !e.dragging) &&
    await page.ev(atRest), horizontal)
  const [x, y] = from
  await page.ev(`document.querySelector('${panel}').addEventListener('pointerdown',
    e => { window.testPointer = e.pointerId }, { once: true }); true`)
  const mouse = (type, dy, buttons) => page.session.send('Input.dispatchMouseEvent',
    { type, button: 'left', buttons, clickCount: 1, x, y: y+dy })
  await mouse('mousePressed', 0, 1)
  try {
    await mouse('mouseMoved', 90, 1)
    check('取消前确实已开始指针拖动', await page.ev(`Number.isInteger(window.testPointer) &&
      !!document.querySelector('[data-dragging=true]')`))
    await page.ev(`document.querySelector('${panel}').dispatchEvent(new PointerEvent('pointercancel',
      {bubbles:true, pointerId:window.testPointer, pointerType:'mouse'}))`)
    check('pointercancel 在松开鼠标前清除拖动', await page.ev("!document.querySelector('[data-dragging=true]')"))
  } finally { await mouse('mouseReleased', 90, 0) }
  await page.until(atRest)
  check('取消后仍打开且保持正确的滚动锁', await page.ev("document.body.style.overflow === 'hidden'"))
}

async function draft(page, check) {
  await openItemList(page)
  await page.click('a[aria-label="新增物品"]')
  const input = 'dialog input[aria-label="物品名称"]'
  await page.until(`!!document.querySelector('${input}')`)
  const value = await page.typeText(input, '合成键盘视口草稿')
  for (const height of [420,844]) {
    await page.setViewport({ width: 390, height })
    await page.until(`innerHeight === ${height}`)
    await page.waitAnimationsIdle()
    check(`可用高度 ${height} 时保留焦点、草稿和底部边界`, await page.ev(`document.activeElement === document.querySelector('${input}') &&
      document.activeElement.value === ${JSON.stringify(value)} &&
      document.querySelector('${panel}').getBoundingClientRect().bottom <= innerHeight+1`))
  }
}

export async function appEdges(test) {
  await test('late-read', lateRead)
  await test('resize-and-cancel', resizeAndCancel)
  await test('focused-draft', draft)
}
