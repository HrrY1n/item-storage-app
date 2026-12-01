import { useLayoutEffect, useState, type ButtonHTMLAttributes, type ReactNode, type RefObject } from 'react'
import ModalLayer from './ModalLayer'

const paths = {
  edit: 'M13 5H5v14h14v-8m-10 4 1-4 8-8 3 3-8 8z',
  share: 'M8 8H5v13h14V8h-3m-4 6V2m-4 4 4-4 4 4',
  code: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h3v3h-3zm5 2h2v5h-5',
  layout: 'M3 4h18v5H3zm0 9h7v7H3zm11 0h7v7h-7z',
  quantity: 'M4 4h16v16H4zm4 8h8m-4-4v8',
  component: 'M4 5h6a3 3 0 0 1 6 0h4v5a3 3 0 1 1 0 6v4h-6a3 3 0 1 0-6 0H4z',
  delete: 'M4 6h16m-12 0V3h8v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
}
export function DetailMenuItem({ icon, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: keyof typeof paths }) {
  return <button type="button" {...props}><svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[icon]} /></svg>{children}</button>
}

export default function DetailMenu({ open, anchor, onClose, children }: {
  open: boolean; anchor: RefObject<HTMLButtonElement | null>; onClose: () => void; children: ReactNode
}) {
  const [position, setPosition] = useState({ top: 20, right: 16 })
  useLayoutEffect(() => {
    if (!open || !anchor.current) return
    const measure = () => {
      const box = anchor.current?.getBoundingClientRect()
      if (box) setPosition({
        top: Math.min(Math.max(8, box.top), Math.max(8, window.innerHeight - 408)),
        right: Math.max(12, window.innerWidth - box.right - 4),
      })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open, anchor])
  return <ModalLayer open={open} label="物品操作" onClose={onClose}>
    <div className="fixed inset-0" onClick={onClose} />
    <div className="detail-menu" style={position}>{children}</div>
  </ModalLayer>
}
