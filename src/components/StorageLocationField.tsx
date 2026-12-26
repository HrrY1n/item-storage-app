import { useId, useMemo, useState } from 'react'
import { useItems } from '../features/data/hooks'

/** 复用物品已有的位置文本。仅展开时查询，不创建额外的位置记录。 */
function LocationChoices({ onChoose }: { onChoose: (path: string) => void }) {
  const items = useItems()
  const paths = useMemo(() => {
    const choices = new Set<string>()
    const recent = (items ?? []).filter(item => item.containerPath && item.status !== 'disposed')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    for (const item of recent) {
      if (item.containerPath) choices.add(item.containerPath)
      if (choices.size === 8) break
    }
    return [...choices]
  }, [items])
  if (!items) return null
  if (!paths.length) return <p className="mt-2 text-caption text-ink-tertiary">填好位置保存物品，下次可以在这里直接选。</p>
  return <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="最近使用的位置">
    {paths.map(path => <button key={path} type="button" onClick={() => onChoose(path)}
      className="press-row min-h-11 max-w-full break-all rounded-control bg-accent-soft px-3 py-2 text-left text-secondary text-accent">
      {path}
    </button>)}
  </div>
}

export default function StorageLocationField({value, onChange, label = '存放位置'}: {value: string; label?: string; onChange: (value: string) => void}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return <div className="min-w-0">
    <div className="location-field field-shell flex min-h-14 items-center gap-2 rounded-card bg-surface pl-3.5 pr-2">
      <svg width="18" height="18" className="shrink-0 text-ink-secondary" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
        <path d="M20 10c0 5.2-8 12-8 12S4 15.2 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.7"/>
      </svg>
      <label htmlFor={id} className="shrink-0 text-secondary text-ink-secondary">{label}</label>
      <input id={id} aria-label={label} autoComplete="off" maxLength={256} value={value}
        className="h-11 min-w-0 flex-1 bg-transparent text-body text-ink-primary outline-none placeholder:text-ink-tertiary"
        placeholder="如 书房/第二层" onChange={event => onChange(event.target.value)} />
      <button type="button" className="press-text min-h-11 min-w-11 shrink-0 text-secondary text-accent"
        aria-label="最近使用的位置" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '最近'}</button>
    </div>
    {open && <div className="px-2 pb-2"><LocationChoices onChoose={path => { onChange(path); setOpen(false) }} /></div>}
  </div>
}
