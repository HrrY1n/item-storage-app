import { useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode, type RefObject } from 'react'
import ModalLayer from './ModalLayer'
import './detailMenu.css'

const paths = {
  edit: 'M13 5H5v14h14v-8m-10 4 1-4 8-8 3 3-8 8z',
  merge: 'M6 20v-2c0-5 6-5 6-10V4m0 0L8 8m4-4 4 4m2 12v-2c0-2-1.5-3.5-3.5-5',
  share: 'M8 8H5v13h14V8h-3m-4 6V2m-4 4 4-4 4 4',
  code: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h3v3h-3zm5 2h2v5h-5',
  layout: 'M3 4h18v5H3zm0 9h7v7H3zm11 0h7v7h-7z',
  quantity: 'M4 4h16v16H4zm4 8h8m-4-4v8',
  component: 'M4 5h6a3 3 0 0 1 6 0h4v5a3 3 0 1 1 0 6v4h-6a3 3 0 1 0-6 0H4z',
  delete: 'M4 6h16m-12 0V3h8v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
}
export function MoreIcon() {
  return <svg aria-hidden width="21" height="21" viewBox="0 0 24 24" fill="none"><path d="M6.5 12h.1m5.4 0h.1m5.4 0h.1" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round"/></svg>
}

export function DetailMenuItem({ icon, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: keyof typeof paths }) {
  return <button type="button" {...props}><svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[icon]} /></svg>{children}</button>
}

export default function DetailMenu({ open, anchor, onClose, children, label = '物品操作', besideRow = false }: {
  open: boolean; anchor: RefObject<HTMLButtonElement | null>; onClose: () => void; children: ReactNode
  label?: string; besideRow?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = panel.current
    const bounds = menu?.parentElement
    const trigger = anchor.current
    if (!open || !menu || !bounds || !trigger) return
    const row = besideRow ? trigger.parentElement : null
    const measure = () => {
      const box = trigger.getBoundingClientRect()
      const frame = bounds.getBoundingClientRect()
      const height = menu.offsetHeight
      // 多行标签也要完整露出。上下都放不下时，优先使用空白更多的一侧。
      let top = box.top
      if (row) {
        const rect = row.getBoundingClientRect()
        const below = frame.bottom - rect.bottom
        top = below >= height + 4 || below >= rect.top - frame.top ? rect.bottom + 4 : rect.top - height - 4
      }
      menu.style.top = Math.max(0, Math.min(top - frame.top, frame.height - height)) + 'px'
      menu.style.right = Math.max(0, Math.min(frame.right - box.right - 4, frame.width - menu.offsetWidth)) + 'px'
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bounds)
    observer.observe(menu)
    if (row) observer.observe(row)
    return () => observer.disconnect()
  }, [open, anchor, besideRow])
  return <ModalLayer open={open} label={label} onClose={onClose}>
    <div className="fixed inset-0" onClick={onClose} />
    <div className="detail-menu-frame">
      <div ref={panel} className="detail-menu">{children}</div>
    </div>
  </ModalLayer>
}
