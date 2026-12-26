// 只标记手指/鼠标触发的控件焦点。键盘、无指针的辅助操作及首次访问沿用浏览器的焦点提示。
let pointer = false
let marked: HTMLElement | null = null

function clearMark() {
  marked?.removeAttribute('data-pointer-focus')
  marked = null
}

function markControl(element: Element | null) {
  if (!pointer || !(element instanceof HTMLElement) ||
      !element.matches('button, a[href], select, input:is([type=checkbox], [type=radio], [type=range], [type=month]), section[tabindex="0"]')) return
  if (element === marked) return
  clearMark()
  element.setAttribute('data-pointer-focus', '')
  marked = element
}

export function usingPointer() {
  return pointer
}

export function trackFocusFeedback() {
  let endPress: (() => void) | undefined
  const reset = () => {
    pointer = false
    endPress?.()
    clearMark()
  }
  const press = (event: PointerEvent) => {
    endPress?.()
    if (!event.isPrimary || event.button !== 0) return
    pointer = true
    // 键盘已聚焦的按钮再次被手指按下，不一定产生新的 focusin。
    if (event.target instanceof Element && document.activeElement?.contains(event.target)) {
      markControl(document.activeElement)
    }
    // 部分触屏直到抬手合成 click 前才应用 :active。只在接触期间跟踪一个控件，
    // 不捕获指针，不拦截滚动、系统手势或浏览器对 click 的判定。
    if (event.pointerType === 'mouse' || !(event.target instanceof Element)) return
    const button = event.target.closest('button, a[href], label.press-row')
    if (!button || button.matches(':disabled, [aria-disabled="true"]')) return
    const { clientX, clientY, pointerId } = event
    const move = (next: PointerEvent) => {
      if (next.pointerId === pointerId && Math.hypot(next.clientX - clientX, next.clientY - clientY) > 10) endPress?.()
    }
    button.setAttribute('data-contact', '')
    document.addEventListener('pointermove', move, { passive: true, capture: true })
    endPress = () => {
      document.removeEventListener('pointermove', move, true)
      button.removeAttribute('data-contact')
      endPress = undefined
    }
  }
  const release = () => endPress?.()
  const activate = (event: MouseEvent) => {
    if (event.isTrusted && event.detail === 0 && !(event instanceof PointerEvent && event.pointerType)) reset()
  }
  const focus = () => markControl(document.activeElement)
  const listeners = new AbortController()
  const options = { capture: true, passive: true, signal: listeners.signal }
  document.addEventListener('pointerdown', press, options)
  document.addEventListener('pointerup', release, options)
  document.addEventListener('pointercancel', release, options)
  document.addEventListener('keydown', reset, options)
  document.addEventListener('click', activate, options)
  document.addEventListener('focusin', focus, options)
  document.addEventListener('focusout', clearMark, options)
  // 窗口离开时才重置。捕获子控件 blur 会在打开下一层前丢失指针来源。
  window.addEventListener('blur', reset, { signal: listeners.signal })
  return () => {
    listeners.abort()
    reset()
  }
}
