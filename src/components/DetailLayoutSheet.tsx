import { useRef } from 'react'
import ModalSheet from './ModalSheet'
import ReorderButtons from './ReorderButtons'
import SelectionCheck from './SelectionCheck'
import { detailSections, type DetailLayout, type DetailSection } from '../features/ui/detailLayout'

export default function DetailLayoutSheet({ open, onClose, value, onChange }: {
  open: boolean; onClose: () => void; value: DetailLayout; onChange: (layout: DetailLayout) => void
}) {
  const dragged = useRef<DetailSection | null>(null)
  const move = (id: DetailSection, target: DetailSection) => {
    if (id === target) return
    const index = value.order.indexOf(target)
    const order = value.order.filter(section => section !== id)
    order.splice(index, 0, id)
    onChange({ ...value, order })
  }
  return <ModalSheet open={open} onClose={onClose} label="自定义详情布局" variant="picker" size="content">
    <header className="flex items-center justify-between px-5 py-2">
      <h2 tabIndex={-1} data-modal-autofocus className="text-section outline-none">自定义详情布局</h2>
      <button type="button" className="sheet-action text-right text-accent" onClick={onClose}>完成</button>
    </header>
    <div className="min-h-0 overflow-y-auto px-4 pb-[calc(24px+env(safe-area-inset-bottom))]">
      <p className="px-1 pb-2 text-caption text-ink-tertiary">选择要显示的组件，拖动右侧把手调整顺序。</p>
      {value.order.map((id, index) => <div key={id} data-detail-section={id} className="flex items-center gap-1 border-b border-line">
        <label className="press-row flex min-h-12 min-w-0 flex-1 items-center gap-2.5 px-1.5">
          <SelectionCheck checked={!value.hidden.includes(id)} onChange={() => onChange({
            ...value, hidden: value.hidden.includes(id) ? value.hidden.filter(section => section !== id) : [...value.hidden, id],
          })} />{detailSections[id]}
        </label>
        <ReorderButtons name={detailSections[id]} index={index} count={value.order.length}
          onMove={direction => move(id, value.order[index + (direction === 'up' ? -1 : 1)])} />
        <span aria-hidden="true" className="grid h-11 w-11 shrink-0 touch-none select-none place-items-center text-ink-tertiary"
          onPointerDown={event => { dragged.current = id; event.currentTarget.setPointerCapture(event.pointerId) }}
          onPointerUp={event => {
            if (dragged.current !== id) return
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-detail-section]')?.getAttribute('data-detail-section') as DetailSection | null
            if (target && value.order.includes(target)) move(id, target)
            dragged.current = null
          }}
          onPointerCancel={() => { dragged.current = null }}>
          <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M3 6h14M3 10h14M3 14h14" />
          </svg>
        </span>
      </div>)}
    </div>
  </ModalSheet>
}
