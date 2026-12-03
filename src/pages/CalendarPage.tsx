import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useCalendarEvents, useItems } from '../features/data/hooks'
import { formatPurchaseDate, todayString } from '../domain/purchase'
import { organizerRepository } from '../db/repositories/organizerRepository'
import { itemRepository } from '../db/repositories/itemRepository'
import { addNativeCalendarEvent, hasNativeItemTools } from '../services/itemMedia'
import ModalSheet from '../components/ModalSheet'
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
  const [timeline, setTimeline] = useState(false)
  const [filter, setFilter] = useState('')
  const [draft, setDraft] = useState<{ day: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<Entry | null>(null)
  const [busy, setBusy] = useState(false)
  const { toast, show } = useToast()
  const [year, month] = day.split('-').map(Number) as [number, number]
  const prefix = day.slice(0, 7)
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
  async function save() {
    if (!draft?.name.trim() || busy) return
    setBusy(true)
    try { await organizerRepository.createEvent(draft.name, draft.day); setDay(draft.day); setFilter(''); setDraft(null) }
    catch (e) { show(e instanceof Error ? e.message : '保存失败') }
    finally { setBusy(false) }
  }
  return <div className="page-content">
    <header className="flex items-center justify-between gap-2"><div><h1 className="text-page-title">日历</h1>
      <p className="text-secondary text-ink-tertiary">{year} 年 {month} 月 · <span className="text-info">{entries.length} 个事件</span></p></div>
      <div className="flex rounded-pill border border-line bg-surface-sunken p-1">{['日历','时间线'].map((x,i) => <button key={x} aria-pressed={timeline === !!i} className={'min-h-9 rounded-pill px-3 text-secondary '+(timeline === !!i ? 'bg-success-soft text-success' : 'text-ink-secondary')} onClick={() => setTimeline(!!i)}>{x}</button>)}</div>
    </header>
    <div className="chrome my-4 flex items-center justify-between gap-1 rounded-pill border border-line px-3">
      <button className="min-h-11 px-1 text-secondary" onClick={() => setDay(today)}>今天</button>
      <div className="flex items-center"><button className="min-h-11 px-2" aria-label="上个月" onClick={() => setDay(todayString(new Date(year,month-2,1)))}>‹</button>
      <input className="max-w-[125px] bg-transparent text-secondary" type="month" aria-label="选择月份" value={prefix} onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setDay(e.target.value+'-01') }}/>
      <button className="min-h-11 px-2" aria-label="下个月" onClick={() => setDay(todayString(new Date(year,month,1)))}>›</button></div>
      <select className="max-w-[90px] bg-transparent text-caption" aria-label="筛选事件" value={filter} onChange={e => setFilter(e.target.value)}><option value="">筛选事件</option>{kinds.map(k => <option key={k}>{k}</option>)}</select>
    </div>
    {!timeline && <div className="mb-4 grid grid-cols-7 text-center">{weekday.map(w => <span key={w} className="py-2 text-caption text-ink-tertiary">{w}</span>)}
      {Array.from({length: count}, (_, i) => {
        const date = new Date(year, month-1, i-firstDay+1)
        const dateKey = todayString(date)
        return <button key={dateKey} aria-label={formatPurchaseDate(dateKey)} aria-pressed={day === dateKey} className="relative flex min-h-12 items-center justify-center" onClick={() => setDay(dateKey)}>
          <span className={'grid h-8 w-8 place-items-center rounded-full '+(day === dateKey ? 'bg-accent text-ink-inverse' : date.getMonth() !== month-1 ? 'text-ink-faint' : '')}>{date.getDate()}</span>
          {marks.has(dateKey) && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-success" />}</button>
      })}</div>}
    <section className="min-h-48 rounded-sheet bg-surface p-4">
      <header className="mb-3 flex items-center justify-between"><h2 className="text-section">{timeline ? year+' 年 '+month+' 月' : formatPurchaseDate(day).replace(/^\d+年/, '')+' 星期'+weekday[new Date(year, month-1, Number(day.slice(-2))).getDay()]}</h2>
      <button className="min-h-11 px-2 text-accent" onClick={() => setDraft({day, name:''})}>＋ 创建事件</button></header>
      {visible.length === 0 && <p className="py-6 text-center text-secondary text-ink-tertiary">暂无事件</p>}
      {visible.map(entry => <div key={entry.id+entry.kind} className="mb-2 flex min-h-11 items-center gap-2 rounded-control bg-surface-sunken px-3">
        <span className="text-caption text-ink-tertiary">{timeline ? entry.day.slice(5) : entry.time ?? '全天'}</span>
        {entry.custom ? <><span className="flex-1">{entry.name}</span>{hasNativeItemTools() && <button aria-label="添加到系统日历" className="min-h-11 px-2 text-accent" onClick={() => void addNativeCalendarEvent(entry.day, entry.name).catch(() => show('无法打开系统日历'))}>日历 ↗</button>}<button aria-label="删除事件" className="min-h-11 px-2 text-danger" onClick={() => setDeleting(entry)}>×</button></>
        : <Link className="flex min-h-11 flex-1 items-center gap-2" to={'/items/'+entry.id} state={{itemBackground: location}}><span aria-hidden="true" className="text-success">⊕</span>{entry.kind} · {entry.name}</Link>}
      </div>)}
    </section>
    <ModalSheet open={draft !== null} label="创建事件" variant="picker" size="content" onClose={() => { if (!busy) setDraft(null) }}>
      {draft && <form className="grid gap-4 p-5" onSubmit={e => { e.preventDefault(); void save() }}>
        <h2 className="text-section">创建事件</h2>
        <input data-modal-autofocus className="field-control min-h-12 rounded-control bg-surface-sunken px-3 text-body" placeholder="事件名称" aria-label="事件名称" value={draft.name} maxLength={160} onChange={e => setDraft({...draft,name:e.target.value})}/>
        <DateField label="事件日期" value={draft.day} onChange={value => setDraft({...draft,day:value})}/>
        <button disabled={busy || !draft.name.trim() || !draft.day} className="h-12 rounded-control bg-accent text-ink-inverse disabled:opacity-40">保存事件</button>
      </form>}
    </ModalSheet>
    <ConfirmDialog open={!!deleting} title="删除此事件？" confirmLabel="删除" danger onCancel={() => setDeleting(null)} onConfirm={() => {
      if (deleting && !busy) { setBusy(true); void itemRepository.softDelete(deleting.id).then(() => setDeleting(null)).catch(() => show('删除失败')).finally(() => setBusy(false)) }
    }} />{toast}
  </div>
}
