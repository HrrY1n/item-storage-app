// Record delivered events as well as the requested CDP trajectory. Mobile hit testing
// can redirect a touch to a nearby control even when elementFromPoint returns a div.
export async function sheetGrip(page) {
  const selector = 'dialog[open] .modal-sheet-panel > [data-sheet-grip]'
  const { x, y } = await page.prepareClick(selector)
  const point = await page.ev(`(() => {
    const grip = document.querySelector('${selector}')
    const hit = document.elementFromPoint(${x}, ${y})
    const panel = grip.closest('.modal-sheet-panel')
    if (!grip.contains(hit) || hit.closest('button,a,input,textarea,select,[contenteditable=true],[role=slider]') ||
        panel.scrollTop > 1 || !panel.closest('dialog:modal')) throw new Error('Grip not actionable')
    return { hit: hit.tagName + '.' + hit.className, scrollTop: panel.scrollTop, height: panel.clientHeight }
  })()`)
  return { ...point, from: [x, y] }
}

export async function traceTouch(page, drag, send) {
  await page.ev(`(() => {
    const controller = new AbortController()
    const events = []
    const panel = document.querySelector('dialog[open] .modal-sheet-panel')
    const sheet = panel.closest('.modal-sheet')
    const backdrop = sheet.querySelector('.modal-sheet-backdrop')
    const capture = e => {
      const t = e.changedTouches[0]
      events.push({ type: e.type, t: e.timeStamp, x: t?.clientX, y: t?.clientY,
        target: e.target.tagName + '.' + e.target.className, grip: !!e.target.closest('[data-sheet-grip]'),
        trusted: e.isTrusted, state: sheet.dataset.state, dragging: sheet.dataset.dragging === 'true',
        scrollTop: panel.scrollTop, ty: new DOMMatrixReadOnly(getComputedStyle(panel).transform).m42,
        opacity: Number(getComputedStyle(backdrop).opacity) })
    }
    for (const type of ['touchstart','touchmove','touchend','touchcancel'])
      document.addEventListener(type, capture, { signal: controller.signal, passive: true })
    window.__finishTouch = () => { controller.abort(); delete window.__finishTouch; return events }
    return true
  })()`)
  let events
  try { await send(drag) }
  finally { events = await page.ev('window.__finishTouch()') }
  return { drag, events }
}
