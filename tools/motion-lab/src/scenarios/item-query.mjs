// Gate only a synthetic item's reads, including duplicate subscriptions in StrictMode.
// Keep the actual repository result so the caller can prove which identity was released.
export async function holdItem(page, id) {
  await page.ev(`(async () => {
    const { itemRepository } = await import('/src/db/repositories/itemRepository.ts')
    const original = itemRepository.getActive
    let release
    const gate = new Promise(resolve => { release = resolve })
    const requests = []
    itemRepository.getActive = function (key) {
      if (key !== ${JSON.stringify(id)}) return original.call(this, key)
      const query = gate.then(() => original.call(this, key))
      requests.push(query)
      return query
    }
    window.itemGate = { requests, async release() {
      itemRepository.getActive = original
      const at = performance.now()
      release()
      const rows = await Promise.all(requests)
      return { at, items: rows.map(({ id, name }) => ({ id, name })) }
    } }
  })()`)
}

export const itemTitle = 'dialog[open] .detail-heading h2'
export async function releaseItem(page) {
  return page.ev('window.itemGate.release()')
}
