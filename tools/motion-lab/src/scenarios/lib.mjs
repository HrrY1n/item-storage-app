// 场景公共步骤：每个场景使用独立的一次性浏览器上下文 + 合成物品。

export const LIST_READY = 'input[aria-label="搜索物品"]'

// Rows are distributed across columns. Bind click, focus and sampling to the
// same synthetic ID even when a column has fewer than five children.
export async function detailTarget(page) {
  const id = await page.ev(`(() => {
    const columns = document.querySelectorAll('[data-layout-view=grid] > .collection-grid-column')
    const index = 4
    const column = columns[index % columns.length]
    const card = column?.querySelectorAll(':scope > [data-item-card]')[Math.floor(index / columns.length)]
    return card?.dataset.layoutId
  })()`)
  if (!id || !/^[\w-]+$/.test(id)) throw new Error('Missing synthetic card identity')
  const selector = `[data-item-card][data-layout-id="${id}"]`
  return { id, selector, link: selector + ` a[href="/items/${id}"]`, targets: panelTargets(selector) }
}

export async function openItemList(page, { count = 12, prefix = '动效样品' } = {}) {
  await page.goto('/items', { waitSelector: LIST_READY })
  const ids = await page.seedItems(count, { prefix })
  await page.until(`document.querySelectorAll('[data-item-card]').length === ${count}`)
  // 列表按需加载图标。先等视口内的图片就绪，再由 waitAnimationsIdle 严格解码。
  await page.until(`[...document.querySelectorAll('[data-item-card] img')].every(img => {
    const rect = img.getBoundingClientRect()
    return rect.bottom <= 0 || rect.top >= innerHeight || rect.width === 0 || (img.complete && img.naturalWidth > 0)
  })`)
  await page.waitAnimationsIdle()
  return ids
}

export async function openDetail(page, { settle = true, link } = {}) {
  await page.click(link ?? (await detailTarget(page)).link)
  await page.until(`!!document.querySelector('.modal-sheet[data-state="open"][data-ready="true"]')`)
  if (settle) await page.waitAnimationsIdle()
}

export async function closeDetail(page) {
  await page.click('button[aria-label="返回"]')
  await page.until(`!document.querySelector('dialog[open]')`)
  await page.waitAnimationsIdle()
}

function panelTargets(selector) {
  return [
    { sel: '.modal-sheet-panel', label: 'panel' },
    { sel: '.modal-sheet-backdrop', label: 'backdrop' },
    { sel: selector, label: 'listCard' },
  ]
}
