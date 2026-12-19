import { useState, type ReactNode } from 'react'
import { platformLabel, PURCHASE_PLATFORMS } from '../domain/purchase'
import type { PurchasePlatform } from '../domain/types'
import ModalSheet from './ModalSheet'

type Value = PurchasePlatform | null
type Props = { value: Value; onChange: (value: Value) => void }

const symbols = {
  none: <><circle cx="12" cy="12" r="8.5"/><path d="M8 12h8"/></>,
  jd: <><path d="M2 4h3l2.4 11h11l2.3-8H6M9 11h8"/><circle cx="9" cy="19" r="1.2"/><circle cx="18" cy="19" r="1.2"/></>,
  taobao: <><path d="M5 7h14l1 12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2L5 7Z"/><path d="M9 10V6a3 3 0 1 1 6 0v4"/></>,
  pinduoduo: <><path d="M4 10a4.7 4.7 0 0 1 8-4 4.7 4.7 0 0 1 8 4c0 3.4-4 7.2-8 10-4-2.8-8-6.6-8-10Z"/><path d="M8 11h8m-4-3v6"/></>,
  xianyu: <><path d="M7 12c4-6.5 10-6.5 15 0-5 6.5-11 6.5-15 0Zm0 0L2 7v10Z"/><circle cx="16.5" cy="11.5" r="1" fill="currentColor" stroke="none"/></>,
  zhuanzhuan: <path d="M4 11a8 8 0 0 1 14-4l2 2m0-5v5h-5m5 4a8 8 0 0 1-14 4l-2-2m0 5v-5h5"/>,
  aihuishou: <path d="M5 19C1 10 9 7 20 4c0 11-3 17-12 15m-5 2L15 10"/>,
  other: <path d="M5 12h.1M12 12h.1M19 12h.1" strokeWidth="3.5"/>,
} satisfies Record<PurchasePlatform | 'none', ReactNode>

export function PlatformSymbol({ value }: { value: Value }) {
  return <svg width="24" height="24" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{symbols[value ?? 'none']}</svg>
}

/** 转为持有内嵌同一组选项，沿用其直接修改临时草稿的交互。 */
export function PurchaseOptions({ value, onChange, toggle = false }: Props & { toggle?: boolean }) {
  return <div className="purchase-options" role="group" aria-label="购买来源">
    {([null, ...PURCHASE_PLATFORMS] as const).map(platform =>
      <button key={platform ?? 'none'} type="button" aria-pressed={value === platform}
        onClick={() => onChange(toggle && value === platform ? null : platform)}
        className="choice-chip category-option flex min-h-20 flex-col items-center justify-center gap-1.5 px-1 py-2 text-secondary">
        <PlatformSymbol value={platform} />
        {platform ? platformLabel(platform) : '未填写'}
        <svg className="selection-mark" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m4.5 8 2.4 2.4 4.6-5"/></svg>
      </button>)}
  </div>
}

export default function PurchasePlatformPicker({ value, onChange, children }: Props & {
  children: (open: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<Value>(null)
  const cancel = () => setOpen(false)
  return <>
    {children(() => { setPending(value); setOpen(true) })}
    <ModalSheet open={open} onClose={cancel} label="购买来源" variant="picker" size="compact">
      <header className="flex min-h-14 shrink-0 items-center justify-between border-b border-line px-4">
        <h2 tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">购买来源</h2>
        <button type="button" onClick={() => { onChange(pending); setOpen(false) }} className="min-h-11 rounded-pill px-4 text-secondary text-accent">完成</button>
        <button type="button" onClick={cancel} className="order-first min-h-11 px-4 text-secondary text-ink-secondary">取消</button>
      </header>
      <div className="min-h-0 overflow-y-auto p-4 pb-[calc(24px+env(safe-area-inset-bottom))]">
        <PurchaseOptions value={pending} onChange={setPending} />
      </div>
    </ModalSheet>
  </>
}
