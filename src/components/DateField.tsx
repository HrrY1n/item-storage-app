import { useId, useRef, useState } from 'react'
import { hasNativeItemTools, pickNativeDate } from '../services/itemMedia'
import ModalSheet from './ModalSheet'
import { clampCalendarDate, formatPurchaseDate, parseDateToDayNumber, todayString } from '../domain/purchase'

/** 年/月/日只修改草稿，明确点「确定」后才通知表单，避免依赖原生日期弹窗的提交时机。 */
export default function DateField({ label, value, onChange, min, max }: {
  label: string
  value: string
  onChange: (value: string) => void
  min?: string
  max?: string
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(todayString())
  const triggerRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const nativePicking = useRef(false)
  const minimum = min && parseDateToDayNumber(min) !== null ? min : undefined
  const maximum = max && parseDateToDayNumber(max) !== null ? max : undefined

  const [year, month, day] = draft.split('-').map(Number)
  const firstYear = Math.min(Number(minimum?.slice(0, 4) ?? 1900), year)
  const lastYear = Math.max(Number(maximum?.slice(0, 4) ?? (new Date().getFullYear() + 100)), year)
  const days = Number(clampCalendarDate(year, month, 31)?.slice(-2))
  const error = minimum && draft < minimum ? `不能早于${formatPurchaseDate(minimum)}`
    : maximum && draft > maximum ? `不能晚于${formatPurchaseDate(maximum)}` : null
  const selectClass = 'field-control num mt-2 h-12 w-full min-w-0 rounded-control bg-surface-sunken px-2 text-body text-ink-primary'

  return <>
    <button ref={triggerRef} type="button" aria-label={`选择${label}`} aria-haspopup="dialog" aria-expanded={open}
      data-date-field={label} data-date-value={value}
      onClick={async () => {
        if (nativePicking.current) return
        triggerRef.current?.focus({ preventScroll: true })
        let next = parseDateToDayNumber(value) !== null ? value : todayString()
        if (!value) {
          if (minimum && next < minimum) next = minimum
          if (maximum && next > maximum) next = maximum
        }
        if (hasNativeItemTools()) {
          nativePicking.current = true
          try {
            const picked = await pickNativeDate({ label, value, min: minimum, max: maximum })
            if (picked === '' || (picked !== null && parseDateToDayNumber(picked) !== null &&
              (!minimum || picked >= minimum) && (!maximum || picked <= maximum))) onChange(picked)
            return
          } catch {
            // A WebView can load newer JS before the native bridge is upgraded.
          } finally {
            nativePicking.current = false
          }
        }
        setDraft(next)
        setOpen(true)
      }}
      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-control border border-line bg-surface-sunken px-3 py-2 text-left text-body text-ink-primary active:bg-accent-soft">
      <span className={value ? 'num' : 'text-ink-tertiary'}>{value ? formatPurchaseDate(value) : '请选择日期'}</span>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M16 3v4M8 3v4M3 11h18" /></svg>
    </button>
    <ModalSheet open={open} label={label} onClose={() => setOpen(false)} variant="picker" size="compact">
      <div data-date-picker className="contents" aria-labelledby={titleId}>
      <header className="shrink-0 px-5 pb-3 pt-2">
        <h2 id={titleId} tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">{label}</h2>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-[calc(20px+env(safe-area-inset-bottom))]">
          <div className="grid grid-cols-[1.2fr_1fr_1fr] gap-3">
            <label className="min-w-0 text-label text-ink-tertiary">年
              <select aria-label="年" value={year} className={selectClass} onChange={event => setDraft(clampCalendarDate(Number(event.target.value), month, day)!)}>
                {Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i).map(y => <option key={y} value={y}>{y}年</option>)}
              </select>
            </label>
            <label className="min-w-0 text-label text-ink-tertiary">月
              <select aria-label="月" value={month} className={selectClass} onChange={event => setDraft(clampCalendarDate(year, Number(event.target.value), day)!)}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => <option key={m} value={m}>{m}月</option>)}
              </select>
            </label>
            <label className="min-w-0 text-label text-ink-tertiary">日
              <select aria-label="日" value={day} className={selectClass} onChange={event => setDraft(clampCalendarDate(year, month, Number(event.target.value))!)}>
                {Array.from({ length: days }, (_, i) => i + 1).map(d => <option key={d} value={d}>{d}日</option>)}
              </select>
            </label>
          </div>
          <p className="num mt-4 text-body text-ink-primary" aria-live="polite">{formatPurchaseDate(draft)}</p>
          {error && <p role="alert" className="mt-2 text-caption text-danger">{error}</p>}
          <div className="mt-5 flex gap-2.5">
            <button type="button" onClick={() => setOpen(false)} className="h-11 flex-1 rounded-control border border-line bg-surface text-secondary text-ink-secondary active:bg-surface-sunken">取消</button>
            {value && <button type="button" onClick={() => { onChange(''); setOpen(false) }} className="h-11 rounded-control px-3 text-secondary text-ink-tertiary">清除</button>}
            <button type="button" disabled={!!error} onClick={() => { onChange(draft); setOpen(false) }} className="h-11 flex-1 rounded-control bg-accent text-secondary font-medium text-ink-inverse active:opacity-80 disabled:opacity-40">确定</button>
          </div>
      </div>
      </div>
    </ModalSheet>
  </>
}
