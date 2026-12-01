import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { useContainerPaths, useItems } from '../features/data/hooks'
import { organizerRepository } from '../db/repositories/organizerRepository'
import ModalSheet from '../components/ModalSheet'

export default function ContainersPage() {
  const items = useItems() ?? []
  const paths = useContainerPaths() ?? []
  const [params, setParams] = useSearchParams()
  const current = params.get('path') ?? ''
  const location = useLocation()
  const [query, setQuery] = useState('')
  const [grid, setGrid] = useState(true)
  const [newName, setNewName] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [descending, setDescending] = useState(false)
  const navigatePath = (path: string) => { setParams(path ? { path } : {}); setQuery('') }
  const prefix = current ? current + '/' : ''
  const folders = paths.filter(path => path.startsWith(prefix) && !path.slice(prefix.length).includes('/') &&
    path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  if (descending) folders.reverse()
  const contents = current ? items.filter(item => item.containerPath === current && item.name.toLowerCase().includes(query.trim().toLowerCase())) : []
  async function create() {
    if (!newName?.trim() || saving) return
    setSaving(true)
    try { const path = await organizerRepository.createContainer(prefix + newName); setNewName(null); navigatePath(path) }
    catch (e) { setError(e instanceof Error ? e.message : '创建失败') }
    finally { setSaving(false) }
  }
  return <div className="page-content">
    {current && <button className="min-h-11 text-accent" onClick={() => navigatePath(current.split('/').slice(0,-1).join('/'))}>‹ 上一级容器</button>}
    <header className="flex items-center justify-between">
      <div><h1 className="text-page-title">{current.split('/').at(-1) || '容器'}</h1><p className="text-secondary text-ink-tertiary">共 {folders.length} 个容器{current && ' · '+contents.length+' 件物品'}</p></div>
      <button className="h-11 w-11 rounded-control bg-accent-soft text-2xl text-accent" aria-label="新建容器" onClick={() => { setError(''); setNewName('') }}>＋</button>
    </header>
    <div className="chrome mt-3 flex items-center gap-2 rounded-pill border border-line px-4">
      <input className="h-12 min-w-0 flex-1 bg-transparent" type="search" aria-label="搜索容器" placeholder="搜索容器" value={query} onChange={e => setQuery(e.target.value)} />
      <button className="min-h-11 px-2 text-accent" onClick={() => setGrid(!grid)} aria-label={grid ? '切换到列表' : '切换到网格'}>{grid ? '☷' : '⊞'}</button>
      <button className="min-h-11 px-2 text-accent" aria-label="按名称反向排序" aria-pressed={descending} onClick={() => setDescending(!descending)}>↕</button>
    </div>
    {!folders.length && !contents.length && <div className="py-[18vh] text-center">
      <svg aria-hidden="true" className="mx-auto mb-4 text-ink-tertiary" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5"/></svg>
      <h2 className="text-section">{query ? '没有匹配结果' : current ? '容器里还没有物品' : '暂无容器'}</h2>
      {!current && !query && <p className="mt-2 text-secondary text-ink-tertiary">点击右上角的添加按钮创建您的第一个容器</p>}
    </div>}
    <div className={'mt-4 grid gap-3 '+(grid ? 'grid-cols-2' : '')}>
      {folders.map(path => <button className="rounded-card border border-line bg-surface p-4 text-left" key={path} onClick={() => navigatePath(path)}>
        <span className="block text-section">▧ {path.slice(prefix.length)}</span><span className="text-caption text-ink-tertiary">{items.filter(i => i.containerPath === path || i.containerPath?.startsWith(path+'/')).length} 件物品</span>
      </button>)}
      {contents.map(item => <Link state={{ itemBackground: location }} to={'/items/'+item.id} key={item.id} className="rounded-card bg-surface p-4">{item.name} ›</Link>)}
    </div>
    {current && <Link className="mt-4 flex min-h-12 items-center justify-center rounded-control bg-accent-soft text-accent" to="/items/new" state={{ itemBackground: location, containerPath: current }}>添加物品到此容器</Link>}
    <ModalSheet open={newName !== null} label="新建容器" size="compact" variant="picker" onClose={() => { if (!saving) setNewName(null) }}>
      <form className="grid gap-4 p-5" onSubmit={e => { e.preventDefault(); void create() }}>
        <h2 className="text-section">新建容器</h2><input data-modal-autofocus aria-label="容器名称" className="h-12 rounded-control bg-surface-sunken px-3" placeholder="容器名称" maxLength={160} value={newName ?? ''} onChange={e => setNewName(e.target.value)} />
        {error && <p role="alert">{error}</p>}<button disabled={saving || !newName?.trim()} className="h-12 rounded-control bg-accent text-ink-inverse disabled:opacity-40">创建</button>
      </form>
    </ModalSheet>
  </div>
}
