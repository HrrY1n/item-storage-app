// Run after the disposable item fixtures in verify-interactions. Exercise real pointer and
// keyboard events, including an iOS-only menu entry. No native share or QR service is used.
export async function verifyFocusFeedback(page, base) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.CapacitorCustomPlatform = { name: 'ios' }
    window.Capacitor = {
      PluginHeaders: [{ name: 'ItemTools', methods: [{name:'qrCode',rtype:'promise'}, {name:'haptic',rtype:'promise'}] }],
      async nativePromise(plugin, method) {
        if (plugin === 'ItemTools' && method === 'haptic') return
        if (plugin === 'ItemTools' && method === 'qrCode') {
          const square = document.createElement('canvas')
          square.width = square.height = 32
          square.getContext('2d').fillRect(8, 8, 16, 16)
          return {base64: square.toDataURL().split(',')[1]}
        }
        throw new Error('Unexpected native call')
      }
    }
  ` })
  const more = 'button[aria-label="更多操作"]'
  const menu = 'dialog[aria-label="物品操作"]'
  const visibleRing = `document.activeElement.matches(':focus-visible') &&
    getComputedStyle(document.activeElement).outlineStyle === 'solid' &&
    parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2`
  const tabRing = `document.activeElement.matches('button') && ${visibleRing}`
  const quiet = `getComputedStyle(document.activeElement).outlineStyle === 'none'`
  const tap = async selector => {
    await page.touchStart(selector)
    await page.touchEnd()
  }
  const settled = selector => page.until(`(() => {
    const element = document.querySelector('${selector}')
    return element && !element.getAnimations().length && element.getBoundingClientRect().top >= 0
  })()`)
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  for (const [theme, width, height, motion] of [['dark', 402, 874, 'no-preference'], ['light', 375, 667, 'reduce']]) {
    await page.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: true})
    await page.send('Emulation.setEmulatedMedia', {features: [
      {name:'prefers-color-scheme', value:theme}, {name:'prefers-reduced-motion', value:motion},
    ]})
    await page.send('Page.navigate', { url: base + '/items' })
    await page.until(`!!window.CapacitorCustomPlatform && !!document.querySelector('.item-card') &&
      document.documentElement.dataset.theme === '${theme}' && !document.querySelector('dialog')`)
    await page.ev("document.querySelector('.item-card').scrollIntoView({block:'center'})")
    await tap('.item-card')
    await settled('[data-sheet="detail"][data-state="open"] .modal-sheet-panel')
    await page.until(`!!document.querySelector('${more}')`)
    for (const [index, label] of [[2,'分享物品卡片'], [3,'物品二维码'], [4,'自定义详情布局'], [6,'添加组件']]) {
      await tap(more)
      await page.until(`!!document.querySelector('${menu}')`)
      await page.check(theme + ' • menu opens quietly before ' + label,
        `document.activeElement.matches('${menu}') && ${quiet} &&
        document.querySelector('${more}').ariaExpanded === 'true' &&
        !document.querySelector('.detail-menu button:focus')`)
      if (index === 2) await page.shot('feedback-menu-' + theme)
      const row = '.detail-menu button:nth-child(' + index + ')'
      await page.touchStart(row)
      await page.until(`document.querySelector('${row}').matches('[data-contact]') &&
        getComputedStyle(document.querySelector('${row}')).backgroundColor !== 'rgba(0, 0, 0, 0)'`)
      await page.check(label + ' • press fills a rounded row without a border', `(() => {
        const s = getComputedStyle(document.querySelector('${row}'))
        return s.backgroundColor !== 'rgba(0, 0, 0, 0)' && parseFloat(s.borderRadius) >= 12 &&
          s.outlineStyle === 'none' && s.borderTopWidth === '0px'
      })()`)
      if (index === 2) {
        await page.shot('feedback-pressed-' + theme)
        await page.touchEnd(true)
        await page.until(`!document.querySelector('[data-contact]') &&
          getComputedStyle(document.querySelector('${row}')).backgroundColor === 'rgba(0, 0, 0, 0)'`)
        await page.check(theme + ' • canceling a touch leaves the menu intact', `document.activeElement.matches('${menu}') && ${quiet}`)
        const point = await page.touchStart(row)
        await page.touchMove(point, 46, 160)
        await page.until(`!document.querySelector('[data-contact]')`)
        await page.touchEnd()
        await page.check(theme + ' • a scroll gesture cancels the row without activating it', `
          document.activeElement.matches('${menu}') && !document.querySelector('[data-contact]') && ${quiet}`)
        await page.touchStart(row)
      }
      await page.touchEnd()
      const sheet = 'dialog[aria-label="' + label + '"]'
      await settled(sheet + ' [data-state="open"] .modal-sheet-panel')
      await page.check(label + ' • heading receives focus, no button is selected',
        `document.activeElement.matches('${sheet} h2[tabindex="-1"]') && ${quiet} &&
          !document.querySelector('${sheet} button:focus') && document.body.style.overflow === 'hidden'`)
      if (index <= 3) {
        const done = sheet + ' header button'
        await page.until(`!!document.querySelector('${sheet} img')?.naturalWidth`)
        await page.check(label + ' • Done is plain text with a full touch target', `(() => {
          const b = document.querySelector('${done}'), s = getComputedStyle(b), r = b.getBoundingClientRect()
          return b.textContent === '完成' && r.width >= 44 && r.height >= 44 && r.right <= innerWidth &&
            s.outlineStyle === 'none' && s.borderWidth === '0px' && s.backgroundColor === 'rgba(0, 0, 0, 0)'
        })()`)
        await page.check(label + ' • preview and primary action fit above the safe area', `(() => {
          const root = document.querySelector('${sheet}'), image = root.querySelector('img')
          const preview = image.getBoundingClientRect(), action = root.querySelector('.press-primary')
          const rect = action.getBoundingClientRect()
          return Math.abs(preview.width / preview.height - image.naturalWidth / image.naturalHeight) < .01 &&
            preview.top >= root.querySelector('header').getBoundingClientRect().bottom - 1 &&
            preview.bottom <= rect.top - 12 && rect.height >= 48 && rect.bottom <= innerHeight - 24 &&
            !action.disabled && action.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
        })()`)
        await page.shot('feedback-' + index + '-' + theme)
        const primary = sheet + ' .press-primary'
        const fill = `getComputedStyle(document.querySelector('${primary}')).backgroundColor`
        const idle = JSON.stringify(await page.ev(fill))
        await page.touchStart(primary)
        await page.until(`${fill} !== ${idle}`)
        await page.touchEnd(true)
        await page.until(`${fill} === ${idle}`)
        await page.check(label + ' • canceled press leaves the preview ready', `
          !document.querySelector('[data-contact]') && !document.querySelector('${primary}').disabled &&
          !document.querySelector('${sheet} [role="alert"]')`)
        await page.touchStart(done)
        await page.until(`parseFloat(getComputedStyle(document.querySelector('${done}')).opacity) < .8`)
        await page.touchEnd()
      } else {
        if (index === 4) {
          const disabled = sheet + ' [data-detail-section]:first-of-type button:disabled'
          await page.touchStart(disabled)
          await page.check(theme + ' • a disabled reorder control cannot be highlighted',
            `!document.querySelector('[data-contact]') &&
            getComputedStyle(document.querySelector('${disabled}')).backgroundColor === 'rgba(0, 0, 0, 0)'`)
          await page.touchEnd(true)
        }
        await page.key('Tab', 9)
        await page.check(label + ' • keyboard takes over immediately', tabRing)
        if (index === 4) {
          await page.key('Tab', 9)
          const checkbox = `document.activeElement.matches('[data-detail-section] input[type=checkbox]')`
          await page.check(theme + ' • layout checkboxes keep visible keyboard focus', checkbox + ' && ' + visibleRing)
          const checked = await page.ev('document.activeElement.checked')
          await page.key(' ', 32)
          await page.check(theme + ' • Space toggles the section and circular check together', `
            ${checkbox} && document.activeElement.checked !== ${checked} &&
            getComputedStyle(document.activeElement).borderRadius === '50%' &&
            (getComputedStyle(document.activeElement.nextElementSibling).display !== 'none') === document.activeElement.checked`)
          await page.key(' ', 32)
          await page.check(theme + ' • Space can restore the section in place', `${checkbox} && document.activeElement.checked === ${checked}`)
        }
        await page.escape()
      }
      await page.until(`!document.querySelector('${sheet}')`)
      await page.check(label + ' • only the child sheet closed',
        `document.querySelectorAll('dialog:modal').length === 1 && !document.querySelector('[data-contact]') &&
          document.activeElement.matches('${more}') && document.activeElement.ariaExpanded === 'false' && ${index <= 3 ? quiet : tabRing}`)
    }
    await page.ev(`document.querySelector('${more}').focus()`)
    await page.key('Enter', 13)
    await page.until(`!!document.querySelector('${menu}')`)
    await page.check(theme + ' • keyboard menu entry remains visible',
      `document.activeElement.matches('.detail-menu button:first-child') && ${tabRing}`)
    await page.send('Emulation.setEmulatedMedia', {features: [
      {name:'prefers-color-scheme', value:theme}, {name:'prefers-reduced-motion', value:motion},
      {name:'prefers-contrast', value:'more'}, {name:'forced-colors', value:'active'},
    ]})
    await page.key('Tab', 9)
    await page.check(theme + ' • forced colors preserve the keyboard indicator',
      `matchMedia('(forced-colors: active)').matches && document.activeElement.matches('.detail-menu button:nth-child(2)') &&
        ${tabRing} && getComputedStyle(document.activeElement).outlineColor !== 'rgba(0, 0, 0, 0)'`)
    await page.escape()
    await page.until(`!document.querySelector('${menu}')`)
    await page.check(theme + ' • Escape returns visible focus to More',
      `document.activeElement.matches('${more}') && ${tabRing}`)
    await page.escape()
    await page.until(`!document.querySelector('dialog') && document.body.style.overflow === ''`)
  }
}
