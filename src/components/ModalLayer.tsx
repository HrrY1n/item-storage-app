import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usingPointer } from '../features/ui/focusFeedback'

let scrollLocks = 0
let previousOverflow = ''
let previousPaddingRight = ''

/** 原生 dialog 管理嵌套层级、焦点和 Escape；滚动锁持续到最后一层关闭。 */
export default function ModalLayer({ open, label, onClose, fitKeyboard = false, children }: {
  open: boolean
  label: string
  onClose: () => void
  fitKeyboard?: boolean
  children: ReactNode
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  // iOS 键盘只缩小可视区域，100dvh 仍包含键盘。跟随 WebKit 自动平移后的可见上沿。
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const dialog = dialogRef.current
    if (!open || !fitKeyboard || !viewport || !dialog) return
    let frame = 0
    const revealInput = () => {
      const field = document.activeElement
      if (!(field instanceof HTMLElement) || !dialog.contains(field) || !field.matches('input,textarea,select')) return
      const panel = field.closest<HTMLElement>('.item-panel-edit-layer, .modal-sheet[data-sheet="detail"] > .modal-sheet-panel')
      if (!panel) return
      const rect = field.getBoundingClientRect()
      const bounds = panel.getBoundingClientRect()
      const top = (panel.querySelector('header')?.getBoundingClientRect().bottom ?? bounds.top) + 8
      const bottom = bounds.bottom - 12
      if (rect.bottom > bottom) panel.scrollTop += rect.bottom - bottom
      else if (rect.top < top) panel.scrollTop -= top - rect.top
    }
    const resize = () => {
      // 外接键盘的输入辅助栏也会挤占可用高度，并将整个页面向上平移。
      const reduced = viewport.scale === 1 && window.innerHeight - viewport.height > 36
      dialog.style.top = reduced ? `${viewport.offsetTop}px` : ''
      dialog.style.setProperty('--visible-dialog-height', reduced ? `${viewport.height}px` : '')
      cancelAnimationFrame(frame)
      if (reduced) frame = requestAnimationFrame(revealInput)
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    dialog.addEventListener('focusin', resize)
    return () => {
      cancelAnimationFrame(frame)
      dialog.removeEventListener('focusin', resize)
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
      dialog.style.top = ''
      dialog.style.removeProperty('--visible-dialog-height')
    }
  }, [open, fitKeyboard])

  useLayoutEffect(() => {
    if (!open) return
    const dialog = dialogRef.current!
    const previousFocus = document.activeElement as HTMLElement | null
    const initial = dialog.querySelector<HTMLElement>('[data-modal-autofocus]')
    // 触摸打开无标题的菜单、照片等时，焦点留在带名称的对话框。
    // 保留键盘打开菜单时的首项导航，以及显式指定的标题、取消按钮和表单输入。
    dialog.autofocus = usingPointer()
    dialog.showModal()
    if (initial) initial.focus({ preventScroll: true })
    else if (dialog.autofocus && document.activeElement !== dialog) dialog.focus({ preventScroll: true })
    if (scrollLocks++ === 0) {
      previousOverflow = document.body.style.overflow
      previousPaddingRight = document.body.style.paddingRight
      const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth
      if (scrollbarWidth > 0) document.body.style.paddingRight = `${parseFloat(getComputedStyle(document.body).paddingRight) + scrollbarWidth}px`
      document.body.style.overflow = 'hidden'
    }
    return () => {
      dialog.close()
      if (--scrollLocks === 0) {
        document.body.style.overflow = previousOverflow
        document.body.style.paddingRight = previousPaddingRight
      }
      if (previousFocus?.isConnected && !previousFocus.closest('dialog:not([open])')) {
        previousFocus.focus({ preventScroll: true })
      }
    }
  }, [open])

  if (!open) return null
  return createPortal(
    <dialog ref={dialogRef} className="modal-layer" role="dialog" aria-modal="true" aria-label={label}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        // 连续 Escape 的原生 cancel 可能不可取消，提前接管以保护未保存表单。
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) onClose()
      }}
      onCancel={event => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      {children}
    </dialog>, document.body,
  )
}
