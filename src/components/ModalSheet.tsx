import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import ModalLayer from './ModalLayer'
import { sheetDragDirection, shouldDismissSheet, type SheetPoint } from '../features/ui/sheetGesture'

export default function ModalSheet({ open, ready = true, label, onClose, onExited, variant, size, children, surfaceRef, surfaceActive = false }: {
  open: boolean
  ready?: boolean
  label: string
  onClose: () => void
  onExited?: () => void
  variant: 'detail' | 'picker'
  size?: 'compact' | 'content' | 'preview' | 'tall'
  children: ReactNode
  /** 覆盖式编辑层：拖拽/回弹/关闭位移只作用于该层，共享面板保持固定。 */
  surfaceRef?: RefObject<HTMLElement | null>
  surfaceActive?: boolean
}) {
  const [present, setPresent] = useState(open)
  const openRef = useRef(open)
  const presentRef = useRef(open)
  const exitedRef = useRef(onExited)
  const closeRef = useRef(onClose)
  const surfaceActiveRef = useRef(surfaceActive)
  surfaceActiveRef.current = surfaceActive
  const sheetRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const measuredHeight = useRef<number | null>(null)
  const sizeAnimation = useRef<Animation | null>(null)
  const previousSize = useRef(size)
  const visible = open || present
  openRef.current = open
  exitedRef.current = onExited
  closeRef.current = onClose
  presentRef.current = open || present

  const finishExit = () => {
    if (openRef.current || !presentRef.current) return
    presentRef.current = false
    setPresent(false)
    exitedRef.current?.()
  }
  const requestClose = () => { if (openRef.current) onClose() }

  useLayoutEffect(() => {
    const panel = panelRef.current
    const sizeChanged = previousSize.current !== size
    previousSize.current = size
    if (!visible || !panel) return
    if (!open) {
      if (sheetRef.current) delete sheetRef.current.dataset.rebounding
      if (sizeAnimation.current && sizeAnimation.current.playState !== 'finished') {
        const height = panel.getBoundingClientRect().height
        sizeAnimation.current.cancel()
        panel.style.height = `${height}px`
      }
      return
    }
    const from = measuredHeight.current
    panel.style.removeProperty('height')
    sizeAnimation.current?.cancel()
    const to = panel.getBoundingClientRect().height
    if (sizeChanged && from !== null && Math.abs(from - to) > 1 && panel.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      sizeAnimation.current = panel.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
    }
    measuredHeight.current = to
  }, [size, visible, open])
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!visible || !panel || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => { measuredHeight.current = panel.getBoundingClientRect().height })
    observer.observe(panel)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const reduce = () => {
      if (!reduced.matches) return
      sizeAnimation.current?.cancel()
      // 关闭途中切换「减少动态效果」会取消 CSS 位移，无法再靠 transitionend 释放滚动锁。
      finishExit()
    }
    reduced.addEventListener('change', reduce)
    return () => { observer.disconnect(); reduced.removeEventListener('change', reduce); sizeAnimation.current?.cancel(); measuredHeight.current = null }
  }, [visible])

  useLayoutEffect(() => {
    const sheet = sheetRef.current, panel = panelRef.current
    if (!visible || !sheet || !panel) return
    // surfaceActiveRef 在组件体逐渲染镜像；surfaceEl 事件期读取，避免 revealed 翻转后读到过期拖拽面。
    const surfaceEl = () => (surfaceActiveRef.current && surfaceRef?.current) || panel
    let gesture: { id: number; kind: 'touch' | 'pointer'; start: SheetPoint; base: number; distance: number; dragging: boolean; samples: SheetPoint[] } | undefined
    let releaseFrame = 0
    const topmost = () => {
      const dialogs = document.querySelectorAll('dialog[open]')
      return openRef.current && panel.closest('dialog') === dialogs[dialogs.length - 1]
    }
    const reset = (surface = surfaceEl()) => {
      const onLayer = surface !== panel
      cancelAnimationFrame(releaseFrame)
      releaseFrame = 0
      if (onLayer) {
        if (openRef.current && surface.dataset.state !== 'closing' && surface.style.getPropertyValue('--sheet-drag-y')) surface.dataset.rebounding = 'true'
        else delete surface.dataset.rebounding
      } else if (openRef.current && sheet.style.getPropertyValue('--sheet-drag-y')) {
        sheet.dataset.rebounding = 'true'
      } else {
        delete sheet.dataset.rebounding
      }
      gesture = undefined
      delete sheet.dataset.dragging
      sheet.style.removeProperty('--sheet-drag-y')
      sheet.style.removeProperty('--sheet-drag-progress')
      if (onLayer) {
        surface.style.removeProperty('--sheet-drag-y')
        surface.style.removeProperty('--sheet-drag-progress')
      }
    }
    const start = (target: EventTarget | null, point: SheetPoint, id: number, kind: 'touch' | 'pointer') => {
      if (releaseFrame || !topmost() || !(target instanceof Element) || target.closest('button,a,input,textarea,select,[contenteditable="true"],[role="slider"]')) return
      const header = target.closest('header,[data-sheet-grip]')
      if (kind === 'pointer' && !header) return
      if (!header) {
        // 一根手指从已滚动的内容开始时，整段手势交给内容，不在途中抢走。
        for (let node: Element | null = target; node && panel.contains(node); node = node.parentElement) {
          if (node.scrollTop > 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return
          if (node === panel) break
        }
      }
      const base = Math.max(0, new DOMMatrixReadOnly(getComputedStyle(surfaceEl()).transform).m42)
      gesture = { id, kind, start: point, base, distance: base, dragging: false, samples: [point] }
    }
    const move = (point: SheetPoint, event: Event) => {
      if (!gesture) return
      if (!topmost()) { reset(); return }
      if (!gesture.dragging) {
        const direction = sheetDragDirection(gesture.start, point)
        if (direction === 'pending') return
        if (direction === 'scroll') { reset(); return }
        // 入场/回弹在方向判定期间仍可移动，接管时使用当前视觉位置。
        gesture.base = Math.max(0, new DOMMatrixReadOnly(getComputedStyle(surfaceEl()).transform).m42)
        delete sheet.dataset.rebounding
        const surface = surfaceEl()
        if (surface !== panel) delete surface.dataset.rebounding
        gesture.dragging = true
      }
      if (event.cancelable) event.preventDefault()
      gesture.samples.push(point)
      while (gesture.samples.length > 2 && point.time - gesture.samples[0].time > 100) gesture.samples.shift()
      gesture.distance = Math.max(0, gesture.base + point.y - gesture.start.y)
      sheet.dataset.dragging = 'true'
      const surface = surfaceEl()
      if (surface === panel) {
        sheet.style.setProperty('--sheet-drag-y', `${gesture.distance}px`)
        sheet.style.setProperty('--sheet-drag-progress', String(Math.min(1, gesture.distance / panel.clientHeight)))
      } else {
        // 编辑层拖拽：位移变量只写到编辑层，共享面板与背板保持原位。
        surface.style.setProperty('--sheet-drag-y', `${gesture.distance}px`)
        surface.style.setProperty('--sheet-drag-progress', String(Math.min(1, gesture.distance / panel.clientHeight)))
      }
    }
    const finish = (point?: SheetPoint) => {
      const current = gesture
      if (!current) return
      const sample = current.samples[0]
      const velocity = point && sample ? (point.y - sample.y) / Math.max(1, point.time - sample.time) : 0
      const dismiss = !!(point && current.dragging && topmost() && shouldDismissSheet(current.distance, panel.clientHeight, velocity))
      if (dismiss) {
        const surface = surfaceEl()
        gesture = undefined
        delete sheet.dataset.dragging
        closeRef.current()
        // 等路由或草稿确认实际提交，再释放位移。路由更新可能晚于下一帧。
        const deadline = performance.now() + 250
        const settleRelease = (time: number) => {
          if (!openRef.current || surface.dataset.state === 'closing' || !topmost() || time >= deadline) {
            reset(surface)
          } else {
            releaseFrame = requestAnimationFrame(settleRelease)
          }
        }
        releaseFrame = requestAnimationFrame(settleRelease)
      } else reset()
    }
    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) { finish(); return }
      const touch = event.touches[0]
      start(event.target, { x: touch.clientX, y: touch.clientY, time: event.timeStamp }, touch.identifier, 'touch')
    }
    const touchMove = (event: TouchEvent) => {
      if (gesture?.kind !== 'touch') return
      if (event.touches.length !== 1) { finish(); return }
      const touch = event.touches[0]
      if (touch.identifier === gesture.id) move({ x: touch.clientX, y: touch.clientY, time: event.timeStamp }, event)
    }
    const touchEnd = (event: TouchEvent) => {
      if (gesture?.kind !== 'touch') return
      const touch = Array.from(event.changedTouches).find(touch => touch.identifier === gesture?.id)
      finish(event.touches.length === 0 && touch ? { x: touch.clientX, y: touch.clientY, time: event.timeStamp } : undefined)
    }
    const pointerStart = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.button !== 0) return
      start(event.target, { x: event.clientX, y: event.clientY, time: event.timeStamp }, event.pointerId, 'pointer')
      if (gesture?.kind === 'pointer') panel.setPointerCapture(event.pointerId)
    }
    const pointerMove = (event: PointerEvent) => {
      if (gesture?.kind === 'pointer' && gesture.id === event.pointerId) move({ x: event.clientX, y: event.clientY, time: event.timeStamp }, event)
    }
    const pointerEnd = (event: PointerEvent) => {
      if (gesture?.kind === 'pointer' && gesture.id === event.pointerId) finish({ x: event.clientX, y: event.clientY, time: event.timeStamp })
    }
    const cancel = () => finish()
    panel.addEventListener('touchstart', touchStart, { passive: true })
    // passive:false 只在判定为下拉面板后阻止原生滚动，其余方向保留浏览器行为。
    panel.addEventListener('touchmove', touchMove, { passive: false })
    panel.addEventListener('touchend', touchEnd)
    panel.addEventListener('touchcancel', cancel)
    panel.addEventListener('pointerdown', pointerStart)
    panel.addEventListener('pointermove', pointerMove)
    panel.addEventListener('pointerup', pointerEnd)
    panel.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      reset()
      panel.removeEventListener('touchstart', touchStart)
      panel.removeEventListener('touchmove', touchMove)
      panel.removeEventListener('touchend', touchEnd)
      panel.removeEventListener('touchcancel', cancel)
      panel.removeEventListener('pointerdown', pointerStart)
      panel.removeEventListener('pointermove', pointerMove)
      panel.removeEventListener('pointerup', pointerEnd)
      panel.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [visible])

  useEffect(() => {
    if (open) {
      setPresent(true)
      return
    }
    if (!present) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finishExit()
      return
    }
    // 只等待被外部冻结的退出位移；取消或无关动画不能阻止释放弹层。
    let timer = 0
    const check = () => {
      if (panelRef.current?.getAnimations().some(animation => animation.playState === 'paused' && 'transitionProperty' in animation && animation.transitionProperty === 'transform')) {
        timer = window.setTimeout(check, 120)
        return
      }
      finishExit()
    }
    timer = window.setTimeout(check, 460)
    return () => window.clearTimeout(timer)
  }, [open, present])

  return <ModalLayer open={open || present} label={label} onClose={requestClose} fitKeyboard={size === 'compact' || variant === 'detail'}>
    <div ref={sheetRef} className="modal-sheet" data-sheet={variant} data-size={size ?? (variant === 'picker' ? 'tall' : undefined)} data-ready={ready} data-state={open ? ready ? 'open' : 'pending' : 'closing'}>
      <div className="modal-sheet-backdrop" onClick={requestClose} />
      <section ref={panelRef} className="modal-sheet-panel" inert={!open || !ready} onTransitionEnd={event => {
        if (event.target === event.currentTarget && event.propertyName === 'transform') {
          if (sheetRef.current) delete sheetRef.current.dataset.rebounding
          finishExit()
        }
      }}>
        <div className="modal-sheet-grip" data-sheet-grip aria-hidden="true"><div className="modal-sheet-handle" /></div>
        {children}
      </section>
    </div>
  </ModalLayer>
}
