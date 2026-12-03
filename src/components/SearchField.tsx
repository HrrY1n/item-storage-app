import { useEffect, useRef, useState, type ReactNode } from 'react'

/** 取消只退出聚焦；清空是独立动作，并保留输入焦点。 */
export default function SearchField({ value, onChange, placeholder, autoFocus = false, children }: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  autoFocus?: boolean
  children?: ReactNode
}) {
  const control = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  const cancel = () => {
    setFocused(false)
    const active = document.activeElement
    if (active instanceof HTMLElement && control.current?.contains(active)) active.blur()
  }
  useEffect(() => {
    const viewport = window.visualViewport
    if (!focused || !viewport) return
    const ensureVisible = () => {
      const field = input.current
      if (!field || document.activeElement !== field) return
      const rect = field.getBoundingClientRect()
      if (rect.bottom > viewport.offsetTop + viewport.height || rect.top < viewport.offsetTop) {
        field.scrollIntoView({ block: 'nearest' })
      }
    }
    viewport.addEventListener('resize', ensureVisible)
    return () => viewport.removeEventListener('resize', ensureVisible)
  }, [focused])
  return <div ref={control} className="search-control" data-focused={focused}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}
    onKeyDown={event => {
      if (focused && event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        cancel()
      }
    }}>
    <div className="field-shell flex h-12 min-w-0 flex-1 items-center gap-2 rounded-control bg-surface pl-3.5 pr-1 transition-colors">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-tertiary" aria-hidden>
        <circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" />
      </svg>
      <input ref={input} value={value} autoFocus={autoFocus} type="search" enterKeyHint="search" aria-label="搜索物品" placeholder={placeholder}
        onChange={event => onChange(event.target.value)} onFocus={() => setFocused(true)}
        className="min-w-0 flex-1 bg-transparent pr-1 text-body text-ink-primary outline-none placeholder:text-ink-faint" />
      {value && <button type="button" aria-label="清空" onPointerDown={event => event.preventDefault()}
        onClick={() => { onChange(''); input.current?.focus({ preventScroll: true }) }}
        className="group grid h-11 w-11 shrink-0 place-items-center rounded-pill text-ink-secondary focus-visible:outline-offset-[-4px]">
        <span className="grid h-6 w-6 place-items-center rounded-pill bg-surface-sunken group-active:bg-accent-soft">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden><path d="M18 6 6 18M6 6l12 12" /></svg>
        </span>
      </button>}
      {children && <div className="search-tools" inert={focused} aria-hidden={focused}>{children}</div>}
    </div>
    <div className="search-cancel" inert={!focused} aria-hidden={!focused}>
      <button type="button" onPointerDown={event => event.preventDefault()} onClick={cancel}
        className="ml-1 h-11 w-[54px] rounded-control text-secondary text-accent active:bg-accent-soft">取消</button>
    </div>
  </div>
}
