import { openItemForm, openIconPicker, PICKER_PANEL, PICKER_BACKDROP } from './iconPickerLib.mjs'
export default {
  id: 'icon-picker-select', title: '图标搜索与选择', description: '真实输入搜索，按压结果选择图标，采集picker退出并核对表单草稿和预览。',
  viewport: { width: 390, height: 844, dpr: 2 },
  spec: { primary: { label: 'picker', signal: 'ty', declaredMs: 260, eventProperty: 'transform' },
    secondary: [{ label: 'pickerBackdrop', signal: 'o', declaredMs: 260, eventProperty: 'opacity' }] },
  async run({ page, runIndex }) {
    await openItemForm(page)
    await page.typeText('input[aria-label="物品名称"]', 'MotionLab draft')
    const preview = `document.querySelector('button[aria-label="更换物品图标"] img').getAttribute('src')`
    const target = '[data-icon-browser] button[aria-pressed="false"]'
    const search = async query => {
      await openIconPicker(page)
      await page.typeText('input[aria-label="搜索全部图标"]', query)
      await page.until(`document.querySelector('[data-icon-scroll] [role=status]')?.textContent.includes('匹配') &&
        !!document.querySelector('${target} img')`)
      await page.waitAnimationsIdle()
      return page.ev(`document.querySelector('${target} img').getAttribute('src')`)
    }
    const oldIcon = await page.ev(preview)
    const expectedIcon = await search('电脑')
    const searched = await page.ev(`document.querySelector('input[aria-label="搜索全部图标"]').value === '电脑' &&
      document.querySelector('${target} img').naturalWidth > 0`)
    const before = await page.screenshot('before')
    const record = await page.capture({ click: target, targets: [{ sel: PICKER_PANEL, label: 'picker' }, { sel: PICKER_BACKDROP, label: 'pickerBackdrop' }], maxMs: 3000 })
    await page.waitAnimationsIdle()
    const after = await page.screenshot('after')
    const checks = [
      { name: '选择真实搜索结果且图标已加载', pass: searched },
      { name: '选择后外层草稿面板和滚动锁保留', pass: await page.ev(`!!document.querySelector('dialog[aria-label="新增物品"][open]') && document.body.style.overflow === 'hidden'`) },
      { name: '搜索结果选择后picker关闭', pass: await page.ev('!document.querySelector(\'.modal-sheet[data-sheet="picker"]\')') },
      { name: '表单预览变为所选图标', pass: expectedIcon !== oldIcon && await page.ev('document.querySelector(\'button[aria-label="更换物品图标"] img\').getAttribute("src")===' + JSON.stringify(expectedIcon)) },
      { name: '草稿输入仍保留', pass: await page.ev('document.querySelector(\'input[aria-label="物品名称"]\').value==="MotionLab draft"') },
    ]
    const shots = [before, after]
    if (runIndex === 1 && !page.skipStills) {
      for (const [fraction, query] of [[.25, '手机'], [.5, '电脑'], [.75, '手机']]) {
        const prior = await page.ev(preview)
        const selected = await search(query)
        shots.push(await page.stillShot('mid-' + Math.round(fraction * 100), {
          click: target, matchSel: PICKER_PANEL, matchProp: 'transform', fraction, expectedMs: 260,
        }))
        await page.until(`!document.querySelector('.modal-sheet[data-sheet="picker"]')`)
        checks.push({ name: `复演 ${fraction * 100}% 后预览对应新选择且草稿仍在`,
          pass: selected !== prior && await page.ev(preview) === selected &&
            await page.ev(`document.querySelector('input[aria-label="物品名称"]').value === 'MotionLab draft'`) })
      }
    }
    return { record, shots, checks }
  },
}
