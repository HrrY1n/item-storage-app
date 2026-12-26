// Runs at the end of verify-interactions in its disposable, local-only browser context.
export async function verifyManagement(page, base) {
  const go = async (path, selector) => {
    await page.send('Page.navigate', { url: base + path })
    await page.until(`location.pathname === '${path}' && !!document.querySelector('${selector}')`)
  }
  const tap = async selector => {
    await page.touchStart(selector)
    await page.touchEnd()
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 1, mobile: true })
  await page.send('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' },
  ] })
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const heading = '.category-heading'
  await go('/categories', heading)
  await page.touchStart(heading)
  await page.check('Category press has an inset, rounded fill independent of disclosure', `(() => {
    const a = document.querySelector('${heading}'), s = getComputedStyle(a,'::before')
    return a.matches('[data-contact]') && parseFloat(s.inset) > 0 && parseFloat(s.borderRadius) >= 12 &&
      s.backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(a).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      a.nextElementSibling.matches('button[aria-expanded=true]:not([data-contact])')
  })()`)
  await page.shot('category-press')
  await page.touchEnd(true)
  await page.check('Canceling a category press leaves no highlight or navigation', `
    location.pathname === '/categories' && !document.querySelector('[data-contact]') &&
    getComputedStyle(document.querySelector('${heading}'),'::before').backgroundColor === 'rgba(0, 0, 0, 0)'`)

  const up = 'button[aria-label="音频设备上移"]'
  const down = 'button[aria-label="音频设备下移"]'
  await go('/settings/categories', up)
  await page.check('Reorder arrows have distinct 44px touch targets within the row', `(() => {
    const a = document.querySelector('${up}').getBoundingClientRect(), b = document.querySelector('${down}').getBoundingClientRect()
    return Math.min(a.width, a.height, b.width, b.height) >= 44 && a.right <= b.left &&
      a.top === b.top && b.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth
  })()`)
  await page.ev(`document.querySelector('${up}').focus()`)
  const before = (a,b) => `!!(document.querySelector('[aria-label="${a}上移"]').compareDocumentPosition(
    document.querySelector('[aria-label="${b}上移"]')) & Node.DOCUMENT_POSITION_FOLLOWING)`
  await page.check('Fixture starts with the default sibling order', before('手机与平板', '音频设备'))
  await page.key('Enter', 13)
  await page.until(before('音频设备', '手机与平板'))
  await page.check('Keyboard reorder follows the moved category', `document.activeElement.matches('${up}:focus-visible')`)
  await page.key('Enter', 13)
  await page.until(`document.querySelector('${up}').disabled`)
  await page.check('At the top, focus follows the enabled direction in the same row',
    `document.activeElement.matches('${down}:focus-visible') && !document.activeElement.disabled`)

  await page.ev(`(async () => {
    const {tagRepository} = await import('/src/db/repositories/tagRepository.ts')
    for (const name of ['办公设备备用','办公设备配件']) await tagRepository.create(name)
    const {categoryRepository} = await import('/src/db/repositories/categoryRepository.ts')
    await categoryRepository.create('书房与客厅的备用电子设备', null)
  })()`)
  const source = 'button[aria-label="更多操作，标签 #办公设备备用"]'
  const other = 'button[aria-label="更多操作，标签 #办公设备配件"]'
  await go('/settings/tags', source)
  await page.check('Tags with a shared prefix remain readable on SE3', `['${source}', '${other}'].every(selector => {
    const trigger = document.querySelector(selector), name = trigger.parentElement.firstElementChild
    return name.scrollWidth <= name.clientWidth && !name.matches('.truncate') &&
      trigger.offsetWidth >= 44 && trigger.offsetHeight >= 44 && trigger.getBoundingClientRect().right <= innerWidth
  })`)
  await tap(source)
  await page.until(`!!document.querySelector('dialog[open] .detail-menu')`)
  await page.check('Tag menu is in bounds, unselected on touch and leaves its source visible', `(() => {
    const box = document.querySelector('.detail-menu').getBoundingClientRect()
    return box.top >= document.querySelector('${source}').getBoundingClientRect().bottom && box.bottom <= innerHeight &&
      box.left >= 0 && box.right <= innerWidth && document.activeElement.matches('dialog') &&
      document.querySelector('${source}').ariaExpanded === 'true'
  })()`)
  await page.shot('tag-actions')
  await page.click('.detail-menu button','删除')
  await page.until(`!!document.querySelector('dialog[aria-label="删除标签 #办公设备备用？"]')`)
  await page.click('dialog button','取消')
  await page.check('Canceling delete restores the correct trigger without removing either tag',
    `!document.querySelector('dialog') && document.activeElement.matches('${source}') && !!document.querySelector('${other}')`)
  await page.key('Enter', 13)
  await page.check('Keyboard opens tag actions with visible focus', `document.activeElement.matches('.detail-menu button:first-child:focus-visible')
    && getComputedStyle(document.activeElement).outlineStyle === 'solid'`)
  await page.key('Enter', 13)
  await page.until(`document.activeElement.ariaLabel === '标签新名称'`)
  await page.check('Rename targets the full source name', `document.activeElement.value === '办公设备备用'`)
  await page.escape()
  await page.check('Esc returns to the same tag', `document.activeElement.matches('${source}:focus-visible')`)
  await page.click(source)
  await page.click('.detail-menu button','合并')
  await page.check('Merge excludes the source and needs an explicit choice', `
    !document.querySelector('dialog .choice-list').textContent.includes('办公设备备用') &&
    document.querySelector('dialog .choice-list').textContent.includes('办公设备配件') && !!document.querySelector('dialog button:disabled')`)
  await page.escape()

  const longName = 'OfficeEquipmentWithWirelessChargingAndTravelAccessories'
  const renamed = `button[aria-label="更多操作，标签 #${longName}"]`
  await page.click(source)
  await page.click('.detail-menu button', '重命名')
  await page.until(`document.activeElement.ariaLabel === '标签新名称'`)
  await page.ev('document.activeElement.select()')
  await page.send('Input.insertText', { text: longName })
  await page.click('dialog button', '保存')
  await page.until(`!document.querySelector('dialog') && !!document.querySelector('${renamed}')`)
  await page.click(renamed)
  await page.check('Tag actions do not obscure a wrapped name', `(() => {
    const row = document.querySelector('${renamed}').parentElement.getBoundingClientRect()
    const menu = document.querySelector('.detail-menu').getBoundingClientRect()
    return (menu.top >= row.bottom || menu.bottom <= row.top) && !document.querySelector('${source}')
  })()`)
  await page.click('.detail-menu button', '删除')
  await page.click('dialog button[data-danger]')
  await page.until(`document.querySelector('[role=status]')?.textContent.includes('${longName}')`)
  await page.check('Deleting a long tag only removes that tag and keeps feedback in bounds', `(() => {
    const toast = document.querySelector('[role=status] > div'), box = toast.getBoundingClientRect()
    return !document.querySelector('${renamed}') && !!document.querySelector('${other}') &&
      box.left >= 16 && box.right <= innerWidth - 16 && toast.scrollWidth <= toast.clientWidth
  })()`)

  const filter = 'button[aria-label="分类筛选"]'
  await go('/items', filter)
  await page.check('Each status segment owns a full 44px touch height without overlapping its neighbours', `(() => {
    const buttons = [...document.querySelectorAll('.collection-status [role=radio]')]
    return buttons.length === 3 && buttons.every(button => {
      const { left, right, top, height } = button.getBoundingClientRect()
      return [left + 1, right - 1].every(x => [-21.5, 0, 21.5].every(dy =>
        button.contains(document.elementFromPoint(x, top + height / 2 + dy))))
    })
  })()`)
  await page.click(filter)
  await page.click('[data-category-value]', '数码与电子')
  await page.check('List toolbar shows the full category with space left for search', `(() => {
    const b = document.querySelector('${filter}'), tools = b.parentElement
    return b.innerText === '数码与电子' && b.scrollWidth <= b.clientWidth && tools.scrollWidth <= tools.clientWidth &&
      b.querySelector('span').scrollWidth <= b.querySelector('span').clientWidth &&
      document.querySelector('input[aria-label="搜索物品"]').getBoundingClientRect().width >= 44
  })()`)
  await page.click('[data-category-value]', '书房与客厅的备用电子设备')
  await page.click(filter)
  await page.check('Long custom filters stay readable when collapsed', `(() => {
    const status = document.querySelector('.collection-results [role=status]')
    return status.innerText.includes('书房与客厅的备用电子设备') && status.scrollWidth <= status.clientWidth &&
      document.querySelector('${filter}').getAttribute('aria-description').includes('书房与客厅的备用电子设备')
  })()`)
}
