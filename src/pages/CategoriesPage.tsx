import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import type { Category } from '../types'
import { childrenOf } from '../domain/categoryTree'
import { useCategories, useItems } from '../features/data/hooks'
import { computeCategoryCounts } from '../features/data/viewModels'
import { CategoryIconTile } from '../components/CategoryCard'

// 只在返回同一条历史记录时恢复，不污染另一次打开分类的状态。
let lastVisit: {key: string; y: number; collapsed: Set<string>} | undefined

function Chevron({ open }: { open?: boolean }) {
  return (
    <svg
      width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
      className={`shrink-0 transition-transform duration-200 ${open === undefined ? 'text-ink-faint' : 'text-ink-secondary'} ${open === undefined ? '' : open ? '-rotate-90' : 'rotate-90'}`}
      aria-hidden="true"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

/** 默认展开真实二级分类；名称、封面与数量都来自当前分类树。 */
function RootCategoryBlock({
  category,
  categories,
  counts,
  expanded,
  onToggle,
}: {
  category: Category
  categories: Category[]
  counts: Map<string, number>
  expanded: boolean
  onToggle: () => void
}) {
  const children = childrenOf(categories, category.id)
  const count = counts.get(category.id) ?? 0
  const directCount = count - children.reduce((sum, child) => sum + (counts.get(child.id) ?? 0), 0)
  const panelId = 'category-children-' + category.id
  return (
    <section className="overflow-hidden rounded-surface border border-line bg-surface shadow-card">
      <div className="flex items-center">
        <Link to={'/categories/' + category.id}
          className="category-heading relative isolate flex min-h-[76px] min-w-0 flex-1 items-center gap-3 rounded-surface px-3.5 py-3 focus-visible:outline-offset-[-4px]">
          <CategoryIconTile category={category} size={44} />
          <div className="min-w-0 flex-1">
            <p className="text-item text-ink-primary [overflow-wrap:anywhere]">{category.name}</p>
            {children.length > 0 && <p className="mt-1 text-caption text-ink-tertiary">{children.length} 个子分类</p>}
          </div>
          <span className="num shrink-0 text-secondary text-ink-secondary">{count} 件</span>
          <Chevron />
        </Link>
        {children.length > 0 && (
          <button type="button" aria-expanded={expanded} aria-controls={panelId}
            aria-label={`${expanded ? '收起' : '展开'}${category.name}子分类`} onClick={onToggle}
            className="mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-pill press:bg-surface-sunken">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-surface-sunken">
              <Chevron open={expanded} />
            </span>
          </button>
        )}
      </div>
      {children.length > 0 && (
        <div id={panelId} className="category-disclosure" data-open={expanded} inert={!expanded} aria-hidden={!expanded}>
        <div className="min-h-0 overflow-hidden"><div className="border-t border-line-inner px-2 pb-1.5 pt-1.5">
          <div className="grid grid-cols-2 gap-x-1 gap-y-0.5">
            {children.map((child) => (
              <Link
                key={child.id}
                to={'/categories/' + child.id}
                className="flex min-h-[62px] min-w-0 items-center gap-2 rounded-control px-1.5 py-2 transition-colors press:bg-surface-sunken sm:hover:bg-surface-sunken"
              >
                <CategoryIconTile category={child} size={36} bare />
                <div className="min-w-0 flex-1">
                  <p className="text-secondary font-medium text-ink-primary [overflow-wrap:anywhere]">{child.name}</p>
                  <p className="num mt-1 text-caption text-ink-tertiary">{counts.get(child.id) ?? 0} 件</p>
                </div>
              </Link>
            ))}
          </div>
          {directCount > 0 && (
            <p className="pb-1 text-caption text-ink-tertiary">另有 {directCount} 件物品直接归入此大类</p>
          )}
        </div></div></div>
      )}
    </section>
  )
}

export default function CategoriesPage() {
  const categories = useCategories()
  const items = useItems()
  const { key } = useLocation()
  const [visit] = useState(() => lastVisit?.key === key ? lastVisit : undefined)
  const [collapsed, setCollapsed] = useState(() => visit?.collapsed ?? new Set<string>())
  const ready = !!categories && !!items
  useEffect(() => {
    if (!ready || !visit) return
    const frame = requestAnimationFrame(() => window.scrollTo({top: visit.y, behavior: 'instant'}))
    return () => cancelAnimationFrame(frame)
  }, [ready, visit])
  if (!categories || !items) {
    return <div className="pt-[calc(16px+env(safe-area-inset-top))]" />
  }

  const roots = childrenOf(categories, null)
  const counts = computeCategoryCounts(items, categories)

  return (
    <div className="pt-[calc(24px+env(safe-area-inset-top))]" onClickCapture={event => {
      if (event.target instanceof Element && event.target.closest('a')) lastVisit = {key, y: window.scrollY, collapsed}
    }}>
      <header className="animate-fade-rise flex items-baseline justify-between gap-3 px-5 sm:px-7">
        <div className="min-w-0">
          <h1 className="text-page-title text-ink-primary">分类</h1>
          <p className="mt-2 text-secondary text-ink-tertiary">
            <span className="num text-item text-ink-primary">{roots.length}</span> 个一级 ·{' '}
            <span className="num text-item text-ink-primary">{categories.length - roots.length}</span> 个子分类
          </p>
          <p className="mt-1 text-caption text-ink-tertiary">共 {items.length} 件物品 · 分类件数含子分类</p>
        </div>
        <Link
          to="/settings/categories"
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-end text-secondary text-ink-secondary transition-colors press:text-ink-primary"
        >
          管理
        </Link>
      </header>

      <div className="mt-4 grid items-start gap-3 px-4 sm:px-7 lg:grid-cols-2 lg:gap-4">
        {roots.map((category) => (
          <RootCategoryBlock key={category.id} category={category} categories={categories} counts={counts}
            expanded={!collapsed.has(category.id)} onToggle={() => setCollapsed(previous => {
              const next = new Set(previous)
              if (next.has(category.id)) next.delete(category.id)
              else next.add(category.id)
              return next
            })} />
        ))}
      </div>
    </div>
  )
}
