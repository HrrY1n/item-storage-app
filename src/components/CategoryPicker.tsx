import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getIconPath } from '../data/icons'
import { childrenOf } from '../domain/categoryTree'
import type { Category } from '../domain/types'
import ModalSheet from './ModalSheet'

// 预设分类是两级。用户自建的更深层级按相对路径展示，保留原来可选的每一级。
function categoryGroups(categories: Category[]) {
  const ids = new Set(categories.map(c => c.id))
  const parents = new Set(categories.map(c => c.parentId))
  const roots = childrenOf(categories, null)
  roots.push(...categories.filter(c => c.parentId !== null && !ids.has(c.parentId)))
  return roots.map(root => {
    const options: { id: string; label: string }[] = []
    function append(parentId: string, prefix: string) {
      for (const child of childrenOf(categories, parentId)) {
        const label = prefix + child.name
        options.push({ id: child.id, label })
        if (parents.has(child.id)) append(child.id, label + ' / ')
      }
    }
    append(root.id, '')
    return { root, options }
  })
}

interface Props {
  categories: Category[]
  value: string | null
  onChange: (id: string) => void
  /** 识别结果仅能选择可唯一匹配的末级分类，父级仍用于导航。 */
  allowed?: Category[]
  onClear?: () => void
  children: (open: () => void) => ReactNode
}

/** 新增与编辑共用。每次打开都从外层草稿重新定位，取消或下滑不提交临时选择。 */
export default function CategoryPicker({ categories, value, onChange, allowed, onClear, children }: Props) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const available = useMemo(() => allowed && new Set(allowed.map(c => c.id)), [allowed])
  const groups = useMemo(() => {
    const all = categoryGroups(categories)
    if (!available) return all
    return all.map(group => ({ ...group, options: group.options.filter(option => available.has(option.id)) }))
      .filter(group => available.has(group.root.id) || group.options.length > 0)
  }, [categories, available])
  const findGroup = (id: string | null) => groups.find(g => g.root.id === id || g.options.some(c => c.id === id))
  const selection = findGroup(pending)
  const current = selection ?? groups[0]
  const canApply = !!selection && !!pending && (!available || available.has(pending))
  const scroller = useRef<HTMLDivElement>(null)
  const cancel = () => setOpen(false)

  // 小屏上已选的子分类可能在首屏以下。只滚动选择器，不移动背后的编辑页。
  useLayoutEffect(() => {
    const area = scroller.current
    if (!open || !area) return
    const active = area.querySelector('[aria-label="子分类"] [aria-pressed="true"]')
      ?? area.querySelector('[aria-pressed="true"]')
    if (!active) return
    const overflow = active.getBoundingClientRect().bottom - area.getBoundingClientRect().bottom
    if (overflow > 0) area.scrollTop += overflow + 12
  }, [open, current?.root.id])

  return <>
    {children(() => { setPending(value); setOpen(true) })}
    <ModalSheet open={open} onClose={cancel} label="分类" variant="picker">
      <header className="flex min-h-14 items-center justify-between border-b border-line px-4">
        <h2 tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">分类</h2>
        <button type="button" disabled={!canApply}
          onClick={() => {
            if (!canApply || !pending) return
            onChange(pending)
            setOpen(false)
          }}
          className="sheet-action px-4 text-secondary text-accent disabled:opacity-40">完成</button>
        <button type="button" onClick={cancel} className="sheet-action order-first px-4 text-secondary text-ink-secondary">取消</button>
      </header>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto p-4 pb-[calc(24px+env(safe-area-inset-bottom))]">
        <div className="category-options" role="group" aria-label="大类">
          {groups.map(group => <button key={group.root.id} type="button" aria-pressed={current === group}
            className="choice-chip category-option flex min-h-20 flex-col items-center justify-center gap-1 px-1 py-2 text-caption"
            onClick={() => {
              if (selection === group) return
              setPending(findGroup(value) === group ? value : group.root.id)
            }}>
            <img src={getIconPath(group.root.iconKey ?? 'other')} width="36" height="36" alt="" draggable={false}/>
            {group.root.name}
            <svg className="selection-mark" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m4.5 8 2.4 2.4 4.6-5"/></svg>
          </button>)}
        </div>
        {current && current.options.length > 0 && <div className="mt-5 grid grid-cols-2 gap-2" role="group" aria-label="子分类">
          <p className="col-span-2 mb-1 px-1 text-label text-ink-tertiary">子分类</p>
          {(available ? current.options : [{ id: current.root.id, label: '直接归入大类' }, ...current.options]).map(option =>
            <button key={option.id} type="button" aria-pressed={pending === option.id}
              className="choice-chip choice-tick min-h-11 rounded-control py-2 text-secondary"
              onClick={() => setPending(option.id)}>{option.label}</button>)}
        </div>}
        {onClear && value && <button type="button" onClick={() => { onClear(); setOpen(false) }}
          className="press-text mt-3 min-h-11 w-full text-secondary text-accent">清除分类建议</button>}
        {!current && <p className="text-center text-secondary text-ink-secondary">暂无分类，请先在设置中添加分类。</p>}
      </div>
    </ModalSheet>
  </>
}
