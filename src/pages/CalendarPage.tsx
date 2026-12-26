import { useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useCalendarEvents, useItems } from '../features/data/hooks'
import { clampCalendarDate, formatPurchaseDate, todayString } from '../domain/purchase'
import { useUpdateGuard } from '../features/pwa/PwaUpdateContext'
import { organizerRepository } from '../db/repositories/organizerRepository'
import { itemRepository } from '../db/repositories/itemRepository'
import { addNativeCalendarEvent, hasNativeItemTools } from '../services/itemMedia'
import ModalSheet from '../components/ModalSheet'
import OverviewBackButton from '../components/OverviewBackButton'
import SegmentedControl from '../components/SegmentedControl'
import DateField from '../components/DateField'
import ConfirmDialog from '../components/Dialogs'
import { useToast } from '../components/Toast'

type Entry = { day: string; kind: string; name: string; id: string; time?: string; custom?: boolean }
const kinds = ['创建物品', '购入', '到期', '保修到期', '处置', '自建事件']
const weekday = ['日','一','二','三','四','五','六']

export default function CalendarPage() {
  const items = useItems()
  const events = useCalendarEvents()
  const location = useLocation()
  const today = todayString()
  const [day, setDay] = useState(today)
  // 只在明确选日时更新，避免 1 月 31 日经过二月后，三月也停在 28 日。
  const preferredDay = useRef(Number(today.slice(-2)))
  const [timeline, setTimeline] = useState(false)
  const [filter, setFilter] = useState('')
  const [draft, setDraft] = useState<{ day: string; name: string } | null>(null)
  const [discarding, setDiscarding] = useState(false)
  useUpdateGuard(draft !== null, 'calendar-event')
  const [deleting, setDeleting] = useState<Entry | null>(null)
  const [busy, setBusy] = useState(false)
  const { toast, show } = useToast()
  const [year, month] = day.split('-').map(Number) as [number, number]
  const prefix = day.slice(0, 7)
  function selectDay(date: string) {
    preferredDay.current = Number(date.slice(-2))
    setDay(date)
  }
  function selectMonth(y: number, m: number) {
    const index = y * 12 + m - 1
    const next = clampCalendarDate(Math.floor(index / 12), index % 12 + 1, preferredDay.current)
    if (next) setDay(next)
  }
  const entries = useMemo(() => {
    const result: Entry[] = []
    for (const item of items ?? []) {
      const created = new Date(item.createdAt)
      if (Number.isFinite(created.getTime())) result.push({ kind: '创建物品', day: todayString(created), time: created.toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit'}), id: item.id, name: item.name })
      for (const [kind, date] of [['购入', item.purchaseDate], ['到期', item.expiresOn], ['保修到期', item.warrantyExpiresAt], ['处置', item.disposedAt]] as const) {
        if (date) result.push({ day: date, kind, name: item.name, id: item.id })
      }
    }
    for (const e of events ?? []) if (e.scheduledOn) result.push({ day: e.scheduledOn, kind: '自建事件', name: e.name, id: e.id, custom: true })
    return result.filter(entry => entry.day.startsWith(prefix) && (!filter || entry.kind === filter))
      .sort((a,b) => a.day.localeCompare(b.day) || (a.time ?? '').localeCompare(b.time ?? ''))
  }, [items, events, prefix, filter])
  const firstDay = new Date(year, month-1, 1).getDay()
  const monthDays = new Date(year, month, 0).getDate()
  const count = Math.ceil((firstDay + monthDays)/7)*7
  const marks = new Set(entries.map(entry => entry.day))
  const visible = timeline ? entries : entries.filter(entry => entry.day === day)
  const selectedDate = formatPurchaseDate(day).replace(/^\d+年/, '')
  function requestClose() {
    if (busy || !draft) return
    if (draft.name.trim() || draft.day !== day) setDiscarding(true)
    else setDraft(null)
  }
  async function save() {
    if (!draft?.name.trim() || !draft.day || busy || discarding) return
    setBusy(true)
    try { await organizerRepository.createEvent(draft.name, draft.day); selectDay(draft.day); setFilter(''); setDraft(null) }
    catch (e) { show(e instanceof Error ? e.message : '保存失败') }
    finally { setBusy(false) }
  }
  return <div className="page-content">
    <header className="flex flex-wrap items-center gap-2 min-[360px]:gap-3">
      <OverviewBackButton />
      <h1 className="text-page-title">日历</h1>
      <div className="view-switch ml-auto w-[136px] shrink-0 min-[360px]:w-[156px] [&_button]:min-h-11 [&_button]:text-secondary">
        <SegmentedControl
          ariaLabel="日历视图"
          value={timeline ? 'timeline' : 'calendar'}
          onChange={value => setTimeline(value === 'timeline')}
          options={[
            { value: 'calendar', label: '日历' },
            { value: 'timeline', label: '时间线' },
          ]}
        />
      </div>
    </header>
    <div className="my-1 flex items-center justify-between gap-2 text-secondary">
      <p className="text-ink-tertiary">本月 <span className="text-info">{entries.length} 个事件</span></p>
      <select className="min-h-11 rounded-control bg-transparent text-ink-secondary" aria-label="筛选事件" value={filter} onChange={e => setFilter(e.target.value)}><option value="">筛选事件</option>{kinds.map(k => <option key={k}>{k}</option>)}</select>
    </div>
    <div className="chrome mb-2 flex items-center justify-between rounded-pill border border-line px-2">
      <button className="min-h-11 min-w-11 shrink-0 rounded-pill text-secondary text-accent press:bg-accent-soft" onClick={() => selectDay(today)}>今天</button>
      <div className="flex min-w-0 items-center">
        <button className="h-11 w-11 shrink-0 rounded-pill text-xl press:bg-accent-soft" aria-label="上个月" onClick={() => selectMonth(year, month - 1)}>‹</button>
        <input className="h-11 w-[125px] min-w-0 rounded-control bg-transparent text-secondary focus:text-accent" type="month" aria-label="选择月份" value={prefix} onChange={e => {
          if (/^\d{4}-\d{2}$/.test(e.target.value)) {
            const [y, m] = e.target.value.split('-').map(Number)
            selectMonth(y, m)
          }
        }}/>
        <button className="h-11 w-11 shrink-0 rounded-pill text-xl press:bg-accent-soft" aria-label="下个月" onClick={() => selectMonth(year, month + 1)}>›</button>
      </div>
    </div>
    {!timeline && <div className="mb-4 grid grid-cols-7 text-center">{weekday.map(w => <span key={w} className="py-2 text-caption text-ink-tertiary">{w}</span>)}
      {Array.from({length: count}, (_, i) => {
        const date = new Date(year, month-1, i-firstDay+1)
        const dateKey = todayString(date)
        const selected = day === dateKey
        const isToday = today === dateKey
        const hasEvents = marks.has(dateKey)
        const tone = selected ? 'bg-accent font-semibold text-ink-inverse'
          : isToday ? 'border border-accent font-semibold text-accent'
          : date.getMonth() !== month-1 ? 'text-ink-faint' : ''
        return <button key={dateKey} aria-label={formatPurchaseDate(dateKey)} aria-pressed={selected}
          aria-current={isToday ? 'date' : undefined} aria-description={hasEvents ? '有事件' : undefined}
          className="group relative flex min-h-11 items-center justify-center rounded-full focus-visible:outline-offset-[-2px]"
          onClick={() => selectDay(dateKey)}>
          <span className={'num grid h-8 w-8 place-items-center rounded-full motion-safe:transition-colors motion-safe:duration-150 group-press:bg-accent-soft group-press:text-accent ' + tone}>{date.getDate()}</span>
          {hasEvents && <span aria-hidden="true" className="absolute bottom-px h-1 w-1 rounded-full bg-accent" />}
        </button>
      })}</div>}
    <section className="min-h-48 rounded-sheet bg-surface p-4">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-1">
        <h2 className="text-section" aria-live="polite">{timeline ? '已选 ' + selectedDate : selectedDate + ' 星期' + weekday[new Date(year, month-1, Number(day.slice(-2))).getDay()]}</h2>
        <button className="press-text min-h-11 shrink-0 px-2 text-accent" onClick={() => setDraft({day, name:''})}>＋ 创建事件</button>
      </header>
      {visible.length === 0 && <p className="py-6 text-center text-secondary text-ink-tertiary">暂无事件</p>}
      {visible.map(entry => <div key={entry.id+entry.kind} className="mb-2 flex min-h-11 flex-wrap items-center gap-x-2 rounded-control bg-surface-sunken px-3">
        <div className="flex min-w-0 flex-auto items-baseline gap-2">
          <span className={'shrink-0 text-caption ' + (timeline && entry.day === day ? 'font-semibold text-accent' : 'text-ink-tertiary')}>{timeline ? entry.day.slice(5) : entry.time ?? '全天'}</span>
          {entry.custom ? <span className="min-w-0 py-2 [overflow-wrap:anywhere]">{entry.name}</span>
          : <Link className="press-row flex min-h-11 min-w-0 flex-1 items-baseline gap-2 py-2" to={'/items/'+entry.id} state={{itemBackground: location}}>
            <span aria-hidden="true" className="shrink-0 text-accent">⊕</span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{entry.kind} · {entry.name}</span>
          </Link>}
        </div>
        {entry.custom && <div className="ml-auto flex shrink-0 items-center gap-2">
          {hasNativeItemTools() && <button aria-label="添加到系统日历" className="press-text min-h-11 shrink-0 text-accent" onClick={() => void addNativeCalendarEvent(entry.day, entry.name).catch(() => show('无法打开系统日历'))}>日历 ↗</button>}
          <button aria-label="删除事件" className="press-icon h-11 w-11 shrink-0 text-danger" onClick={() => setDeleting(entry)}>×</button>
        </div>}
      </div>)}
    </section>
    <ModalSheet open={draft !== null} label="创建事件" variant="picker" size="compact" onClose={requestClose}>
      {draft && <form className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain p-5 pb-[calc(20px+env(safe-area-inset-bottom))]" onSubmit={e => { e.preventDefault(); void save() }}>
        <div className="flex items-center justify-between">
          <h2 className="text-section">创建事件</h2>
          <button type="button" className="sheet-action text-accent" disabled={busy} onClick={() => setDraft(null)}>取消</button>
        </div>
        <input data-modal-autofocus className="field-control min-h-12 rounded-control bg-surface-sunken px-3 text-body" placeholder="事件名称" aria-label="事件名称" value={draft.name} maxLength={160} onChange={e => setDraft({...draft,name:e.target.value})}/>
        <DateField label="事件日期" value={draft.day} onChange={value => setDraft({...draft,day:value})}/>
        <button disabled={busy || !draft.name.trim() || !draft.day} className="press-primary h-12 rounded-control bg-accent text-ink-inverse disabled:opacity-40">保存事件</button>
      </form>}
    </ModalSheet>
    <ConfirmDialog open={discarding} title="放弃创建事件？" message="已填写的内容还没有保存。" cancelLabel="继续编辑" confirmLabel="放弃草稿" danger
      onCancel={() => setDiscarding(false)}
      onConfirm={() => { setDiscarding(false); setDraft(null) }} />
    <ConfirmDialog open={!!deleting} title="删除此事件？" confirmLabel="删除" danger onCancel={() => setDeleting(null)} onConfirm={() => {
      if (deleting && !busy) { setBusy(true); void itemRepository.softDelete(deleting.id).then(() => setDeleting(null)).catch(() => show('删除失败')).finally(() => setBusy(false)) }
    }} />{toast}
  </div>
}
