import assert from 'node:assert/strict'

// A fresh browser context, including a new IndexedDB, is supplied for each case.
export async function verifyOrganizing({ test, field, pause }) {
  const se = page => page.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 1, mobile: true })
  const category = 'document.querySelector(\'button[aria-label="选择分类"]\')'
  const storage = 'input[aria-label="存放位置"]'
  const search = 'input[type="search"]'
  const picker = 'dialog[open][aria-label="分类"] button'
  const dbRows = "(async () => (await import('/src/db/db.ts')).db.items.toArray())()"
  const settle = async (page, name) => {
    await pause(430)
    assert(await page.ev('document.documentElement.scrollWidth <= innerWidth'))
    await page.shot(name)
  }

  await test('keyboard panning keeps item header and storage field reachable', async page => {
    await se(page)
    await page.nav('/items')
    await page.ev('document.querySelector("a.nav-add").click()')
    await page.wait('!!document.querySelector(' + JSON.stringify(storage) + ')', 'storage field')
    await pause(450)
    await page.fill(storage, '827')
    for (const [height, offset] of [[595, 71], [340, 201], [340, 30], [667, 0]]) {
      await page.ev(`(() => {
        const v = visualViewport
        Object.defineProperty(v, 'height', {configurable:true, value:${height}})
        Object.defineProperty(v, 'offsetTop', {configurable:true, value:${offset}})
        v.dispatchEvent(new Event('resize'))
        v.dispatchEvent(new Event('scroll'))
      })()`)
      await pause(180)
      const positions = await page.ev(`[...document.querySelectorAll('dialog[open] header button,dialog[open] input[aria-label="存放位置"]')].map(el=>{
        const r=el.getBoundingClientRect()
        return [r.top,r.bottom,el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))]
      })`)
      assert.equal(positions.length, 3)
      for (const [top, bottom, hit] of positions) {
        assert(top >= offset && bottom <= height + offset && hit, JSON.stringify({height, offset, positions}))
      }
    }
    await page.click('取消', 'dialog[open] header button')
    await page.wait('document.body.innerText.includes("继续编辑")', 'location counts as draft')
    await page.click('继续编辑')
    assert.equal(await page.ev('document.querySelector(' + JSON.stringify(storage) + ').value'), '827')
    return { pannedKeyboard: true, accessoryBar: true, retainedInput: true }
  })

  await test('light SE viewport inherits category and wish and rejects a stale conversion', async page => {
    await se(page)
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    await page.nav('/categories')
    await page.ev('[...document.querySelectorAll("main a")].find(el => el.textContent.includes("电脑设备")).click()')
    await page.wait('document.body.innerText.includes("添加到此分类")', 'computer devices')
    await page.ev('document.querySelector("a.nav-add").click()')
    await page.wait(category + '?.textContent.includes("电脑设备")', 'computer default')
    await settle(page, 'fromcategory')
    await page.click('取消', 'dialog[open] header button')
    await page.wait('location.pathname.startsWith("/categories/")', 'clean cancel')
    await page.nav('/items')
    await page.click('心愿', '[role=radio]')
    await page.ev('document.querySelector("a.nav-add").click()')
    await page.wait('document.querySelector(\'button[aria-label="选择状态"]\')?.textContent.includes("心愿")', 'wish default')
    await settle(page, 'fromwish')
    await page.fill(field, '便携风扇')
    await page.click('保存', 'dialog[open] header button')
    await page.wait('location.pathname==="/items" && document.querySelector("main").innerText.includes("便携风扇")', 'wish saved')
    const [row] = await page.ev(dbRows)
    await page.nav('/items/' + row.id)
    await page.click('转为持有')
    await page.wait('document.body.innerText.includes("确认购入")', 'purchase sheet')
    // Simulate another local writer while the original confirmation sheet remains open.
    await page.ev('import("/src/db/repositories/itemRepository.ts").then(({itemRepository}) => itemRepository.adjustQuantity(' + JSON.stringify(row.id) + ',1))')
    await pause(350)
    await page.ev('[...document.querySelectorAll("dialog[open] button")].find(b=>b.textContent.includes("确认购入")).scrollIntoView({block:"center"})')
    await page.click('确认购入', 'dialog[open] button')
    await page.wait('document.body.innerText.includes("物品已更新")', 'stale operation blocked')
    const [kept] = await page.ev(dbRows)
    assert.deepEqual([kept.quantity, kept.status], [2, 'wishlist'])
    await settle(page, 'stale-wish')
    return { defaultScreens: true, concurrentUpdatePreserved: true }
  })

  await test('category selection is reversible and saved items stay in the source category', async page => {
    await se(page)
    await page.nav('/categories')
    const first = 'document.querySelector("main button[aria-expanded]")'
    await page.ev(first + '.click()')
    await pause(420)
    const shoes = '[...document.querySelectorAll("main a")].find(el => el.textContent.includes("鞋履"))'
    await page.ev(shoes + '.scrollIntoView({block:"center",behavior:"instant"})')
    const y = await page.ev('scrollY')
    assert(y > 0)
    await page.ev(shoes + '.click()')
    await page.wait('document.body.innerText.includes("添加到此分类")', 'empty category')
    await page.click('添加到此分类', 'main a')
    await page.wait(category + '?.textContent.includes("鞋履")', 'inherited category')
    await pause(380)
    await page.ev(category + '.click()')
    await pause(350)
    await page.click('数码与电子', picker)
    await page.click('摄影摄像', picker)
    await page.click('取消', picker)
    await pause(300)
    assert(await page.ev(category + '.textContent.includes("鞋履")'))
    await page.fill(field, '晨跑鞋')
    await page.fill('textarea[aria-label="物品描述"]', '雨天防滑')
    await page.fill(storage, '卧室 / 鞋柜 / 上层')
    await page.ev('document.activeElement.blur()')
    await settle(page, 'shoes-form')
    await page.click('保存', 'dialog[open] header button')
    await page.wait('location.pathname.startsWith("/categories/") && document.querySelector("main").innerText.includes("晨跑鞋")', 'return with card')
    await settle(page, 'shoes-category')
    assert.equal((await page.ev(dbRows))[0].iconAssetId, 'preset-shoes')
    assert.equal((await page.ev(dbRows))[0].containerPath, '卧室/鞋柜/上层')
    await page.ev('document.querySelector(\'main header button[aria-label="返回"]\').click()')
    await page.wait(first + '?.getAttribute("aria-expanded")==="false"', 'preserved disclosure')
    await pause(380)
    assert(Math.abs(await page.ev('scrollY') - y) < 5)
    await page.nav('/items')
    await page.fill(search, '鞋柜 鞋履 防滑')
    await page.wait('document.querySelector("main").innerText.includes("晨跑鞋")', 'list search')
    await settle(page, 'shoes-list')
    await page.click('心愿', '[role=radio]')
    await page.ev('document.querySelector("a.nav-add").click()')
    await page.wait('document.querySelector(\'button[aria-label="选择状态"]\')?.textContent.includes("心愿")', 'wish status')
    assert(await page.ev('!document.querySelector(\'input[aria-label="购买单价"]\')'))
    await page.fill(field, '登山鞋')
    await page.click('最近', 'dialog[open] button[aria-label="最近使用的位置"]')
    await page.wait('!!document.querySelector(\'[role=group][aria-label="最近使用的位置"] button\')', 'previous locations')
    await page.click('卧室', 'dialog[open] button')
    assert.equal(await page.ev('document.querySelector(\'input[aria-label="存放位置"]\').value'), '卧室/鞋柜/上层')
    await page.click('保存', 'dialog[open] header button')
    await page.wait('location.pathname==="/items" && document.querySelector("main").innerText.includes("登山鞋")', 'reveal wish')
    const rows = await page.ev(dbRows)
    assert.equal(rows.length, 2)
    assert.equal(rows.find(row => row.name === '登山鞋').status, 'wishlist')
    await page.nav('/')
    await page.ev('document.querySelector(\'a[href="/search?all=1"]\').click()')
    await page.wait('document.querySelector("main").innerText.includes("全部物品 · 2")', 'view all items')
    assert(await page.ev('!document.activeElement.matches("input") && ["晨跑鞋","登山鞋"].every(name=>document.querySelector("main").innerText.includes(name))'))
    await settle(page, 'both-statuses')
    await page.fill(search, '鞋柜 鞋履 防滑')
    await page.wait('document.body.innerText.includes("1 个结果") && document.body.innerText.includes("晨跑鞋")', 'global search')
    await page.ev('document.activeElement.blur()')
    await settle(page, 'shoes-search')
    return { preserveCategory: true, preservePosition: true, reuseLocation: true, wishDefault: true, allStatuses: true, searchParity: true }
  })

  await test('invalid quantity and pasted prices never silently save the previous values', async page => {
    await se(page)
    await page.nav('/items/new')
    await page.fill(field, '三支铅笔')
    await page.click('手动输入', 'label')
    const count = 'input[aria-label="物品数量"]'
    const price = 'input[aria-label="购买单价"]'
    await page.fill(count, '0')
    await page.click('保存', 'header button')
    assert.equal(await page.ev('document.querySelector(' + JSON.stringify(count) + ').value'), '0')
    assert.equal((await page.ev(dbRows)).length, 0)
    await settle(page, 'invalid-quantity')
    await page.fill(count, '3')
    await page.fill(price, '10')
    await page.fill(price, '19.999')
    await page.click('保存', 'header button')
    assert(await page.ev('document.body.innerText.includes("购买单价格式不正确")'))
    assert.equal((await page.ev(dbRows)).length, 0)
    await page.fill(price, '19.99')
    await page.click('保存', 'header button')
    await page.wait('location.pathname === "/items"', 'correct input')
    const [row] = await page.ev(dbRows)
    assert.deepEqual([row.quantity, row.purchasePriceCents], [3, 1999])
    await page.nav('/items/' + row.id + '/edit')
    const tag = 'input[aria-label="新建标签"]'
    await page.wait('!!document.querySelector(' + JSON.stringify(tag) + ')', 'tag editor')
    await page.fill(tag, '书写工具')
    assert.equal(await page.ev('document.querySelector(' + JSON.stringify(tag) + ').value'), '书写工具')
    await page.click('保存', 'header button')
    await page.wait('document.body.innerText.includes("新标签还没添加")', 'unconfirmed tag')
    assert(await page.ev('!!document.querySelector(\'input[aria-label="新建标签"]\')'))
    await page.ev('document.querySelector("header button").click()')
    await page.wait('document.body.innerText.includes("继续编辑")', 'preserve tag draft')
    await page.click('继续编辑')
    assert.equal(await page.ev('document.querySelector(\'input[aria-label="新建标签"]\').value'), '书写工具')
    return { rejectsZero: true, rejectsThirdDecimal: true, correctValuesSaved: true, preservedTag: true }
  })

  await test('explicit new-item action uses the current unmatched query without writing a record', async page => {
    await se(page)
    await page.nav('/search')
    await page.fill(search, '收纳盒')
    await page.wait('document.body.innerText.includes("用这个名称新增物品")', 'no results')
    await page.click('用这个名称新增物品', 'main a')
    await page.wait('document.querySelector(' + JSON.stringify(field) + ')?.value === "收纳盒"', 'prefill')
    await page.click('取消', 'dialog[open] header button')
    await page.wait('location.pathname==="/search"', 'return to query')
    assert.equal(await page.ev('document.querySelector(\'input[type="search"]\').value'), '收纳盒')
    assert.equal((await page.ev(dbRows)).length, 0)
    return { prefill: true, cancelPreservesQuery: true, noWrites: true }
  })
}
