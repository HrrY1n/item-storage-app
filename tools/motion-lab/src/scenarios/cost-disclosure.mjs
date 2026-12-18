import { openItemList } from './lib.mjs'
import { motionInterval } from '../metrics.mjs'

// The visual fifth item is in column 1, row 3 at the tested two-column width.
// Resolve neighbours once by real layout IDs, then keep those identities for every frame.
async function costTargets(page) {
  return page.ev(`(() => {
    const columns = document.querySelectorAll('[data-layout-view="grid"] > .collection-grid-column')
    const cards = [...columns].map(column => [...column.querySelectorAll(':scope > [data-item-card][data-layout-id]')])
    if (cards.length !== 2) throw new Error('Expected two masonry columns')
    const [left, right] = cards
    const targets = {card: left[2], beside: right[2], below: left[3], oppositeBelow: right[3]}
    return Object.fromEntries(Object.entries(targets).map(([label, node]) => {
      if (!node?.dataset.layoutId) throw new Error('Missing masonry neighbour: ' + label)
      const selector = '[data-item-card][data-layout-id="' + CSS.escape(node.dataset.layoutId) + '"]'
      if (document.querySelectorAll(selector).length !== 1) throw new Error('Nonunique layout identity')
      return [label, selector]
    }))
  })()`)
}

export function costSpec(expand) {
  return {
    primary: { label: 'details', signal: 'h', declaredMs: expand ? 220 : 180, eventProperty: 'grid-template-rows' },
    secondary: [
      { label: 'card', signal: 'h' },
      { label: 'beside', signal: 'y', stable: true },
      { label: 'oppositeBelow', signal: 'y', stable: true },
      { label: 'below', signal: 'y' },
    ],
  }
}

export function layoutChecks(record, expand) {
  const frames = record.frames.map(frame => frame.tg)
  const complete = frames.length >= 5 && ['card','details','beside','below','oppositeBelow'].every(label =>
    frames.every(f => f[label]?.id && f[label].id === frames[0][label].id))
  const offset = (f, key) => f[key].y - f.card.y - f.card.h
  const first = frames[0]
  const below = motionInterval(record, 'below', 'y')
  return [
    { name: '五个采样目标全程存在且身份不变', pass: complete },
    ...['beside', 'oppositeBelow'].map(label => ({
      name: label + ' 对侧卡片全程保持位置', pass: (motionInterval(record, label, 'y')?.amplitude ?? Infinity) < 1,
    })),
    { name: '同列后卡连续移动，方向与开合一致', pass: complete && below?.changes >= 2 &&
      (expand ? below.net > 40 : below.net < -40) && new Set(frames.map(f => Math.round(f.below.y))).size > 2 },
    { name: '每帧明细高度、卡片高度和同列后卡位移一致，间隔不跳变', pass: complete && frames.every(f =>
      Math.abs(f.card.y - first.card.y) < 1 &&
      Math.abs(f.card.h - first.card.h - (f.details.h - first.details.h)) < 1 &&
      Math.abs(offset(f, 'below') - offset(first, 'below')) < 1) },
  ]
}

export async function runCost(ctx, expand) {
  const { page, runIndex } = ctx
  await openItemList(page)
  const ids = await costTargets(page)
  const DETAILS = ids.card + ' .item-card-details'
  const TOGGLE = ids.card + ' .item-card-toggle'
  const normalize = async () => {
    const value = await page.ev('document.querySelector(' + JSON.stringify(TOGGLE) + ').getAttribute("aria-expanded")')
    if ((value === 'true') === expand) await page.click(TOGGLE)
    await page.waitAnimationsIdle()
    await page.prepareClick(TOGGLE)
  }
  await normalize()
  const before = await page.screenshot('before')
  const record = await page.capture({ click: TOGGLE, targets: [{ sel: DETAILS, label: 'details' },
    ...Object.entries(ids).map(([label, sel]) => ({ label, sel }))], settleMs: 420, maxMs: 3000 })
  await page.waitAnimationsIdle()
  const after = await page.screenshot('after')
  const checks = [
    { name: 'aria-expanded终态正确', pass: await page.ev('document.querySelector(' + JSON.stringify(TOGGLE) + ').getAttribute("aria-expanded")===' + JSON.stringify(String(expand))) },
    { name: '明细data-expanded及高度终态正确', pass: await page.ev('(()=>{const d=document.querySelector(' + JSON.stringify(DETAILS) + ');return d.dataset.expanded===' +
      JSON.stringify(String(expand)) + '&&' + (expand ? 'd.getBoundingClientRect().height>40' : 'd.getBoundingClientRect().height<1') + '})()') },
    ...layoutChecks(record, expand),
  ]
  const stills = []
  if (runIndex === 1 && !page.skipStills) for (const fraction of [.25, .5, .75]) {
    await normalize()
    stills.push(await page.stillShot('mid-' + Math.round(fraction * 100),
      { click: TOGGLE, matchSel: DETAILS, matchProp: 'grid-template-rows', fraction, expectedMs: costSpec(expand).primary.declaredMs }))
  }
  return { record, shots: [before, after, ...stills], checks }
}
export default { id: 'cost-disclosure-expand', title: '卡片成本明细展开', viewport: { width: 390, height: 844, dpr: 2 },
  description: '真实按压展开成本明细，并逐帧验证相邻卡与后续行位置。', spec: costSpec(true), run: ctx => runCost(ctx, true) }
