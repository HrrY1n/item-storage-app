import { useCallback, useEffect, useMemo, useState } from 'react'
import SearchField from '../components/SearchField'
import { useLayoutMotion } from '../features/ui/useLayoutMotion'
import { Link, useLocation } from 'react-router'
import { todayString } from '../domain/purchase'
import {
  ITEM_STATUS_LABELS,
  statusOf,
  warrantyInfo,
} from '../domain/lifecycle'
import type { Item, ItemStatus } from '../domain/types'
import {
  useCategories,
  useItemTagLinks,
  useItems,
  usePresetAssetMap,
  useTags,
} from '../features/data/hooks'
import {
  categoryNameOf,
  filterAndSortItems,
  matchesListStatus,
  tagNamesOf,
  type ItemSortKey,
} from '../features/data/viewModels'
import {
  DISPOSITION_BADGE_LABELS,
  dispositionCounts,
  itemPresentation,
  matchesDispositionFilter,
  type DispositionKind,
} from '../features/data/itemPresentation'
import { readListSessionState, writeListSessionState, type GridDensity } from '../features/ui/listSessionState'
import ItemCard, { ObjectPlate } from '../components/ItemCard'
import { DisposalChip, FINANCE_TONES, StatusChip } from '../components/StatusChip'
import SegmentedControl from '../components/SegmentedControl'
import EmptyState from '../components/EmptyState'
import { finishListReveal, useListReveal } from '../features/ui/listReveal'
import { useGridPinch } from '../features/ui/useGridPinch'
import './itemsList.css'

type ViewMode = 'grid' | 'list'

const DENSITY_NAMES: Record<GridDensity, string> = {
  large: '大卡片',
  compact: '小卡片',
  icons: '仅图标和名称',
}

const SORTS: { key: ItemSortKey; label: string }[] = [
  { key: 'recent', label: '最近添加' },
  { key: 'name', label: '名称' },
  // 已售出物品按净成本排序，标签随状态切换。
  { key: 'cost', label: '总投入' },
  { key: 'daily', label: '日均成本' },
]

const STATUS_TABS: { key: ItemStatus; label: string }[] = [
  { key: 'owned', label: '收纳' },
  { key: 'wishlist', label: '心愿' },
  { key: 'disposed', label: '处置' },
]

/**
 * Large Title 与副标题的词表。
 *
 * ⚠️ 刻意**不做** `${title}物品` 这种拼接 —— 那会产出「已处置物品物品」。
 * 每种lifecycle 的两个词都显式给出，副标题只拼数量。
 */
const PAGE_WORDS: Record<ItemStatus, { title: string; unit: string }> = {
  owned: { title: '物品管理', unit: '物品' },
  wishlist: { title: '心愿物品', unit: '心愿物品' },
  disposed: { title: '已处置物品', unit: '已处置物品' },
}

/** 处置二级筛选与卡片使用同一组标签。 */
const DISPOSITION_FILTERS: { key: DispositionKind | 'all'; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'sold', label: DISPOSITION_BADGE_LABELS.sold },
  { key: 'retired', label: DISPOSITION_BADGE_LABELS.retired },
  { key: 'discarded', label: DISPOSITION_BADGE_LABELS.discarded },
  { key: 'other', label: DISPOSITION_BADGE_LABELS.other },
]

/** 瀑布流列数：断点与原网格一致（2 列，sm 起 3 列，xl 起 4 列），旋转/拉宽实时跟随。 */
function useColumnCount(): number {
  const compute = () => (window.innerWidth >= 1280 ? 4 : window.innerWidth >= 640 ? 3 : 2)
  const [count, setCount] = useState(compute)
  useEffect(() => {
    const queries = [matchMedia('(min-width: 640px)'), matchMedia('(min-width: 1280px)')]
    const update = () => setCount(compute())
    for (const query of queries) query.addEventListener('change', update)
    return () => { for (const query of queries) query.removeEventListener('change', update) }
  }, [])
  return count
}

function IconTile({ item, iconUrl }: { item: Item; iconUrl: string }) {
  const location = useLocation()
  return (
    <Link to={`/items/${item.id}`} state={{ itemBackground: location }} data-layout-id={item.id}
      aria-label={`查看${item.name}详情`} className="collection-icon-tile">
      <ObjectPlate src={iconUrl} alt="" loading="lazy" className="aspect-square w-full rounded-control" />
      <span className="mt-1 line-clamp-2 text-center text-caption font-medium text-ink-primary">{item.name}</span>
    </Link>
  )
}

/**
 * 列表视图：一行一件，横向信息密度更高。
 *
 * ⚠️ Phase 2H.2（勘误 FIX-B）：**与 Grid Card 使用同一个 `itemPresentation`**，
 * 因此指标与财务口径**完全一致** —— Grid 与 List 只能改布局，不能改口径。
 * 列表行额外加回分类名（横向有空间），且**不**在缩略图上叠文字 overlay
 * （52px 上放字不可读），方法语义交给缩略图右下角的 sm 徽标。
 */
function ListRow({
  item,
  to,
  iconUrl,
  categoryName,
  today,
}: {
  item: Item
  to: string
  iconUrl: string
  categoryName: string
  today: string
}) {
  const location = useLocation()
  const p = itemPresentation(item, { today, categoryName })
  const warranty = warrantyInfo(item.warrantyExpiresAt, today)
  const isDisposed = p.badge !== null

  return (
    <Link
      to={to}
      state={{ itemBackground: location }}
      data-layout-id={item.id}
      className="flex min-h-[76px] items-center gap-3.5 px-4 py-2.5 transition-colors duration-150 active:bg-surface-sunken sm:hover:bg-surface-sunken"
    >
      <div className="relative shrink-0">
        <ObjectPlate
          src={iconUrl}
          alt={item.name}
          loading="lazy"
          className="h-14 w-14 rounded-control border border-line-inner"
        />
        {/* 处置方法徽标放缩略图右下角；心愿仍用生命周期 chip */}
        {isDisposed ? (
          <span className="absolute -bottom-1 -right-1">
            <DisposalChip method={p.badge!} size="sm" />
          </span>
        ) : (
          statusOf(item) !== 'owned' && (
            <span className="absolute -bottom-1 -right-1">
              <StatusChip status={statusOf(item)} size="sm" />
            </span>
          )
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-1.5 text-item text-ink-primary"><span className="truncate">{item.name}</span><span className="shrink-0 text-caption text-ink-tertiary" aria-label={`数量 ${item.quantity ?? 1}`}>×{item.quantity ?? 1}</span></p>
        {/* 处置态补回分类名（横向空间够）；非处置态就是分类名 */}
        <p className="mt-0.5 truncate text-caption text-ink-tertiary">
          {isDisposed ? `${p.subtitle} · ${categoryName}` : p.subtitle}
        </p>
        {/* 指标：与 Grid 完全相同的口径，仅排版改为内联 */}
        {p.metrics.length > 0 && (
          <div className="num mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-caption">
            {p.metrics.map((m) => (
              <span key={m.label} className="inline-flex items-baseline gap-1">
                <span className={m.money ? 'text-money' : 'text-ink-primary'}>{m.value}</span>
                <span className="text-ink-tertiary">{m.label}</span>
              </span>
            ))}
            {warranty !== null && statusOf(item) === 'owned' && (
              <span
                className={
                  warranty.state === 'expiring'
                    ? 'text-danger'
                    : warranty.state === 'expired'
                      ? 'text-ink-faint'
                      : 'text-success'
                }
              >
                {warranty.label}
              </span>
            )}
          </div>
        )}
        {/* 财务行：仅已售出。同样不显示「实际持有成本」。*/}
        {p.finance !== null && (
          <div className="num mt-0.5 flex items-baseline gap-2.5 text-caption">
            {p.grossText !== null && (
              <span className="text-ink-tertiary">
                总投入 <span className="text-ink-secondary">{p.grossText}</span>
              </span>
            )}
            <span className={FINANCE_TONES[p.finance.tone]}>{p.finance.value}</span>
          </div>
        )}
      </div>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-faint">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </Link>
  )
}

/**
 * 完整物品列表 —— 浏览全部物品的地方（概览页不再承担这个职责）。
 *
 * 顶部第一层是**生命周期**切换：持有 / 心愿 / 处置。
 * 这三个 tab 对应真实的数据字段，不是纯 UI 筛选。
 */
export default function ItemsListPage() {
  const items = useItems()
  const categories = useCategories()
  const tags = useTags()
  const links = useItemTagLinks()
  const assetMap = usePresetAssetMap()

  // 会话内恢复：同一标签页离开列表（底栏切页）再回来时还原浏览状态。
  // 只读一次作为初值；/items 没有 URL 筛选参数，不存在与导航意图的冲突。
  const [session] = useState(() => readListSessionState())
  const [status, setStatus] = useState<ItemStatus>(session.status)
  const [query, setQuery] = useState(session.query)
  const [categoryId, setCategoryId] = useState<string | null>(session.categoryId)
  const [sort, setSort] = useState<ItemSortKey>(session.sort)
  const [view, setView] = useState<ViewMode>(session.view)
  const [density, setDensity] = useState<GridDensity>(session.density)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const pinch = useGridPinch(density, setDensity)
  function toggleCard(id: string, expanded: boolean) {
    setCollapsed(previous => {
      const next = new Set(previous)
      if (expanded) next.delete(id)
      else next.add(id)
      return next
    })
  }
  /**
   * 处置二级筛选 —— **纯 React UI 状态**。
   * 不写 URL、不写 IndexedDB、不进 sync/D1，因为它不是业务数据。
   */
  const [disposition, setDisposition] = useState<DispositionKind | 'all'>(session.disposition)
  const [filterExpanded, setFilterExpanded] = useState(false)
  const layout = useLayoutMotion(JSON.stringify([status, query, categoryId, sort, view, disposition]))

  /** 恢复的 categoryId 若已不存在（被删除），静默回落到全部分类，不产生错误条目。 */
  const activeRootCategoryIds = useMemo(
    () => new Set((categories ?? []).filter(c => c.parentId === null && c.deletedAt === null).map(c => c.id)),
    [categories],
  )
  useEffect(() => {
    if (categories && categoryId !== null && !activeRootCategoryIds.has(categoryId)) setCategoryId(null)
  }, [categories, categoryId, activeRootCategoryIds])

  // 每次变化写回 sessionStorage；写入失败（隐私模式等）静默忽略，当次会话内状态仍在组件里。
  useEffect(() => {
    writeListSessionState({ status, query, categoryId, sort, view, density, disposition })
  }, [status, query, categoryId, sort, view, density, disposition])

  /** 切换生命周期时重置处置筛选，避免"心愿 tab 下遗留 sold 筛选"这种隐藏态 */
  const handleStatusChange = useCallback((next: ItemStatus) => {
    layout.capture()
    setStatus(next)
    setDisposition('all')
  }, [layout.capture])

  // ⚠️ hooks 必须在任何 early return 之前全部调用完，否则顺序随加载状态变化会炸。
  // 筛选/排序逻辑本身在 viewModels.filterAndSortItems（纯函数，有回归测试）。
  const visible = useMemo(() => {
    if (!items || !categories || !links || !tags) return []
    const base = filterAndSortItems(items, categories, links, tags, {
      status,
      query,
      categoryId,
      sort,
    })
    // 处置二级筛选：仅在处置 tab 生效
    return status === 'disposed'
      ? base.filter((i) => matchesDispositionFilter(i, disposition))
      : base
  }, [items, categories, links, tags, status, query, categoryId, sort, disposition])

  /**
   * 处置方式分桶计数（仅处置 tab 用）。
   *
   * ⚠️⚠️ 必须放在 `if (loading) return null` **之前** ——
   *   放在之后会构成 hooks 顺序违规（React error #310：
   *   "rendered more hooks than during the previous render"），
   *   首屏 loading 时返回、第二次渲染才调用useMemo，hook 数量对不上 → 整页白屏。
   *   这个坑 typecheck 和 vitest 都抓不到，只有真浏览器能发现。
   */
  const dispCounts = useMemo(
    () => (items == null ? null : dispositionCounts(items)),
    [items],
  )

  /**
   * 瀑布流分列（网格视图）：等宽列、高度随内容、按序轮流落列。
   * round-robin 而非按高度贪心——保持「从左到右、逐行往下」的浏览顺序
   * 与筛选/排序的语义一致；卡片自身高度由内容决定，列内无行对齐留白。
   * ⚠️ 必须在 early return 之前（hooks 顺序，见上方 dispCounts 的说明）。
   */
  const largeColumnCount = useColumnCount()
  const columnCount = density === 'compact' ? largeColumnCount + 1 : largeColumnCount
  const gridColumns = useMemo(() => {
    const columns: Item[][] = Array.from({ length: columnCount }, () => [])
    visible.forEach((item, index) => { columns[index % columnCount].push(item) })
    return columns
  }, [visible, columnCount])

  const loading = !items || !categories || !tags || !links || !assetMap
  const revealId = useListReveal()
  useEffect(() => {
    if (!revealId || !items || !categories || !links || !tags || !assetMap) return
    const saved = items.find(item => item.id === revealId)
    if (!saved) return // The IndexedDB live query can deliver the new row after navigation.
    if (!visible.some(item => item.id === revealId)) {
      const nextStatus = matchesListStatus(saved, status) ? status : statusOf(saved)
      setStatus(nextStatus)
      if (query && !filterAndSortItems([saved], categories, links, tags, { status: nextStatus, query }).length) setQuery('')
      if (categoryId && !filterAndSortItems([saved], categories, links, tags, { status: nextStatus, categoryId }).length) setCategoryId(null)
      if (!matchesDispositionFilter(saved, disposition)) setDisposition('all')
      return
    }
    // Wait for route-level scroll restoration before bringing the actual sorted row into view.
    const frame = requestAnimationFrame(() => {
      const card = layout.ref.current?.querySelector<HTMLElement>(`[data-layout-id="${CSS.escape(revealId)}"]`)
      if (!card) return
      card.scrollIntoView({ block: 'center', behavior: 'instant' })
      finishListReveal(revealId)
    })
    return () => cancelAnimationFrame(frame)
  }, [revealId, items, categories, links, tags, assetMap, visible, status, query, categoryId, disposition, layout.ref])
  if (loading) return null

  const today = todayString()

  const counts = {
    owned: items.filter((i) => statusOf(i) === 'owned').length,
    wishlist: items.filter(i => matchesListStatus(i, 'wishlist')).length,
    disposed: items.filter((i) => statusOf(i) === 'disposed').length,
  } satisfies Record<ItemStatus, number>

  const words = PAGE_WORDS[status]
  const allCategories = categories.filter((c) => c.parentId === null)
  const filtered = query.trim() !== '' || categoryId !== null || (status === 'disposed' && disposition !== 'all')

  return (
    <div className="page-content collection-page">
      <div className="collection-controls">
        <header className="collection-header flex items-center justify-between gap-3">
          <div>
            <h1 className="text-page-title text-ink-primary">{words.title}</h1>
            <p className="mt-1.5 text-secondary text-ink-tertiary">
              <span className="num text-ink-primary">{counts[status]}</span> 件{words.unit}
            </p>
          </div>
          <div className="collection-status w-[178px] shrink-0 sm:w-[260px]">
            <SegmentedControl
              ariaLabel="物品状态"
              value={status}
              onChange={handleStatusChange}
              options={STATUS_TABS.map((t) => ({
                value: t.key,
                label: t.label,
                hint: String(counts[t.key]),
              }))}
            />
          </div>
        </header>

        {/* 处置二级筛选：**仅处置 tab 出现**。
            视觉上与生命周期控件成组（间距 mt-2，比下方工具栏的 mt-4 更紧），
            读起来是"生命周期轴的下钻"而不是另一个平级筛选器。
            0 数量显示但禁用 —— 隐藏会让控件宽度在切换时跳动。*/}
        {status === 'disposed' && dispCounts !== null && (
          <div className="mt-3 sm:ml-auto sm:max-w-[360px]">
            <SegmentedControl
              ariaLabel="处置方式"
              value={disposition}
              onChange={value => { layout.capture(); setDisposition(value) }}
              options={DISPOSITION_FILTERS.map((f) => ({
                value: f.key,
                label: f.label,
                hint: String(dispCounts[f.key]),
                // 0 数量显示但禁用；「全部」永远可选
                disabled: f.key !== 'all' && dispCounts[f.key] === 0,
              }))}
            />
          </div>
        )}

        {/* 工具栏：搜索 / 分类 / 排序 / 视图 */}
        <div className="collection-toolbar mt-3">
          <SearchField value={query} onChange={value => { layout.capture(); setQuery(value) }} placeholder="搜索物品">
            <button type="button" aria-label="分类筛选" aria-description="打开分类和卡片大小选项" title="分类与卡片大小" value={categoryId ?? ''} aria-expanded={filterExpanded} aria-controls="item-category-filters"
              onClick={() => setFilterExpanded(value => !value)} className="search-tool max-w-[88px] gap-1 px-2 text-caption">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M4 7h16M7 12h10M10 17h4" /></svg>
              <span className="truncate">{allCategories.find(category => category.id === categoryId)?.name ?? '全部'}</span>
            </button>
            <button
              type="button"
              onClick={() => { layout.capture(); setView(view === 'grid' ? 'list' : 'grid') }}
              aria-label={view === 'grid' ? '切换为列表视图' : '切换为网格视图'}
              className="search-tool shrink-0 rounded-pill active:bg-accent-soft"
            >
              {view === 'grid' ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
                  <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
                  <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
                  <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
                </svg>
              )}
            </button>
            <span className="search-tool collection-sort">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 20V4m-4 4 4-4 4 4m4-4v16m-4-4 4 4 4-4" /></svg>
              <select aria-label="物品排序" value={sort} onChange={(event) => { layout.capture(); setSort(event.target.value as ItemSortKey) }}>
                {SORTS.map(option => <option key={option.key} value={option.key}>{option.key === 'cost' && status === 'disposed' ? '实际持有成本' : option.label}</option>)}
              </select>
            </span>
          </SearchField>
        </div>
        <div id="item-category-filters" className="filter-disclosure" data-open={filterExpanded} inert={!filterExpanded} aria-hidden={!filterExpanded}>
          <div className="min-h-0 overflow-hidden">
            <div role="group" aria-label="卡片大小" className="flex flex-wrap gap-2 pt-3">
              {(Object.keys(DENSITY_NAMES) as GridDensity[]).map(size => (
                <button key={size} type="button" aria-pressed={view === 'grid' && size === density}
                  onClick={() => { setView('grid'); setDensity(size) }}
                  className="min-h-10 rounded-pill border border-line bg-surface px-3 text-caption text-ink-secondary aria-pressed:border-accent-line aria-pressed:bg-accent-soft aria-pressed:text-accent">
                  {DENSITY_NAMES[size]}
                </button>
              ))}
            </div>
            <div role="group" aria-label="筛选分类" className="flex gap-2 overflow-x-auto overscroll-x-contain pb-1 pt-3">
              {[{ id: '', name: '全部分类' }, ...allCategories].map(category => <button key={category.id} type="button" data-category-value={category.id}
                aria-pressed={(categoryId ?? '') === category.id} onClick={() => { layout.capture(); setCategoryId(category.id || null) }}
                className={`choice-chip min-h-10 shrink-0 rounded-pill border px-3 text-caption ${ (categoryId ?? '') === category.id ? 'border-accent-line bg-accent-soft text-accent' : 'border-line bg-surface text-ink-secondary' }`}>{category.name}</button>)}
            </div>
          </div>
        </div>

      </div>

      {/* 结果 */}
      <div className="collection-results mt-4" data-grid={view === 'grid'} {...(view === 'grid' ? pinch : {})}>
        {filtered && (
          <div className="mb-4 flex min-h-8 items-center justify-between gap-3 text-caption">
            <p role="status" className="text-ink-tertiary">找到 <span className="num text-ink-secondary">{visible.length}</span> 件物品</p>
            <button type="button" onClick={() => { layout.capture(); setQuery(''); setCategoryId(null); setDisposition('all') }} className="min-h-8 text-accent hover:underline">重置筛选</button>
          </div>
        )}
        {visible.length === 0 ? (
          <EmptyState
            title={filtered ? '没有匹配的物品' : items.length === 0 ? '还没有物品' : `没有${ITEM_STATUS_LABELS[status]}物品`}
            subtitle={
              query.trim() !== ''
                ? `没有匹配「${query.trim()}」的物品`
                : filtered
                  ? '试试其他分类，或重置筛选查看全部物品'
                  : status === 'wishlist'
                  ? '把将来想买的东西记下来，购入后再转为持有'
                  : status === 'disposed'
                    ? '处置掉的物品会留在这里，持有天数已冻结'
                    : '通过「新增物品」记录第一件物品'
            }
          />
        ) : (
          <div ref={layout.ref} data-layout-view={view} data-density={view === 'grid' ? density : undefined} className={view === 'grid' ? 'collection-grid' : 'divide-y divide-line-inner rounded-surface border border-line bg-surface shadow-card'}>
            {view === 'grid' && density === 'icons' ? visible.map(item => (
              <IconTile key={item.id} item={item} iconUrl={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'} />
            )) : view === 'grid' ? gridColumns.map((column, index) => (
              // 块流 + space-y：卡片 article 自带 self-start（防网格行拉伸），
              // 在 flex-col 列里会收缩宽度，块流下它无效果、卡片自然撑满列宽。
              <div key={index} className="collection-grid-column min-w-0 flex-1">
                {column.map((item) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    name={item.name}
                    to={`/items/${item.id}`}
                    iconUrl={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'}
                    categoryName={categoryNameOf(categories, item.categoryId)}
                    tagNames={tagNamesOf(item.id, links, tags)}
                    today={today}
                    compact={density === 'compact'}
                    expanded={!collapsed.has(item.id)}
                    onExpandedChange={expanded => toggleCard(item.id, expanded)}
                  />
                ))}
              </div>
            )) : visible.map((item) => (
              <ListRow
                key={item.id}
                item={item}
                to={`/items/${item.id}`}
                iconUrl={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'}
                categoryName={categoryNameOf(categories, item.categoryId)}
                today={today}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
