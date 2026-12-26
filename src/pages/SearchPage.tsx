import { useEffect, useMemo, useState } from 'react'
import SearchField from '../components/SearchField'
import { Link, useLocation, useSearchParams } from 'react-router'
import { searchItems } from '../domain/searchItems'
import { categoryPath } from '../domain/categoryTree'
import type { Item } from '../types'
import {
  useCategories,
  useItemTagLinks,
  useItems,
  usePresetAssetMap,
  useTags,
} from '../features/data/hooks'
import { frequentTags, itemsWithTag } from '../features/data/viewModels'
import TagChip from '../components/TagChip'
import { ItemLine } from '../components/ItemCard'
import EmptyState from '../components/EmptyState'

const RECENT_KEY = 'pil.recentSearches'
const RECENT_MAX = 5

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

function persistRecent(list: string[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    /* 忽略隐私模式等写入失败 */
  }
}

export default function SearchPage() {
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const tagParam = searchParams.get('tag')
  const showAll = searchParams.get('all') === '1'

  const items = useItems()
  const categories = useCategories()
  const tags = useTags()
  const links = useItemTagLinks()
  const assetMap = usePresetAssetMap()

  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<string[]>(() => loadRecent())
  // 150ms 防抖实时搜索
  useEffect(() => {
    const t = setTimeout(() => setQuery(input), 150)
    return () => clearTimeout(t)
  }, [input])

  const ready = items && categories && tags && links && assetMap
  const activeTag = tagParam && tags ? tags.find((t) => t.id === tagParam) : undefined

  const results = useMemo(
    () => (ready && query ? searchItems(query, items, categories, tags, links) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, query, items, categories, tags, links],
  )
  const tagResults = useMemo(
    () => (ready && activeTag ? itemsWithTag(items, links, activeTag.id) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, activeTag, items, links],
  )
  const frequent = ready ? frequentTags(items, links, tags, 8) : []

  const rememberQuery = (raw: string) => {
    const q = raw.trim()
    if (!q) return
    setRecent((prev) => {
      const next = [q, ...prev.filter((v) => v !== q)].slice(0, RECENT_MAX)
      persistRecent(next)
      return next
    })
  }

  const clearRecent = () => {
    setRecent([])
    persistRecent([])
  }

  if (!ready) {
    return <div className="pt-[calc(16px+env(safe-area-inset-top))]" />
  }
  const iconOf = (item: Item) => assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'

  return (
    <div className="px-4 sm:px-7">
      <div className="sticky top-0 z-10 -mx-4 bg-canvas px-4 pb-2 pt-[calc(18px+env(safe-area-inset-top))]">
        <form role="search"
          onSubmit={(e) => {
            e.preventDefault()
            rememberQuery(input)
            e.currentTarget.querySelector<HTMLInputElement>('input[type="search"]')?.blur()
          }}
        >
          <SearchField value={input} placeholder="搜索名称、位置或标签" onChange={value => {
            setInput(value)
            if (tagParam) setSearchParams({})
          }} />
        </form>
      </div>

      <div onClickCapture={event => {
        // WebKit 点链接时可能仍聚焦输入框。打开面板前把焦点交给实际入口，
        // 这样原生 dialog 和 ModalLayer 都会返回该入口，键盘不会再被唤起。
        if (!document.activeElement?.matches('input[type="search"]')) return
        if (event.target instanceof Element) {
          event.target.closest<HTMLElement>('a, button')?.focus({ preventScroll: true })
        }
      }}>
        {/* 标签筛选模式 */}
        {activeTag && (
          <div className="pt-2">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <TagChip name={activeTag.name} selected onClick={() => setSearchParams({})} />
              <span className="text-caption text-ink-tertiary">
                {tagResults.length} 件 · 点击标签取消筛选
              </span>
            </div>
            <ResultRows
              rows={tagResults.map((item) => ({
                item,
                matchedVia: categoryPath(categories, item.categoryId),
              }))}
              iconOf={iconOf}
            />
          </div>
        )}

        {/* 初始状态 */}
        {showAll && !activeTag && !query.trim() && (
          <section className="pt-2">
            <div className="mb-2 flex items-center justify-between">
              <h1 className="text-section">全部物品 · {items.length}</h1>
              <Link to="/" replace className="press-text flex min-h-11 items-center text-secondary text-accent">返回概览</Link>
            </div>
            <ResultRows rows={items.map(item => ({ item, matchedVia: categoryPath(categories, item.categoryId) }))}
              iconOf={iconOf} />
          </section>
        )}
        {!showAll && !activeTag && !query.trim() && (
          <div className="space-y-5 pt-2">
            {recent.length > 0 && (
              <section aria-label="最近搜索">
                <div className="mb-1 flex items-center justify-between">
                  <h2 className="text-section text-ink-primary">最近搜索</h2>
                  <button
                    type="button"
                    onClick={clearRecent}
                    className="min-h-11 min-w-11 text-right text-secondary text-accent transition-opacity press:opacity-50"
                  >
                    清除
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recent.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setInput(q)
                        setQuery(q)
                      }}
                      className="choice-chip flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-control px-3 py-2 text-left text-secondary"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-ink-tertiary">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7.5V12l3 2" />
                      </svg>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{q}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {frequent.length > 0 && (
              <section aria-label="常用标签">
                <h2 className="mb-2 text-section text-ink-primary">常用标签</h2>
                <div className="flex flex-wrap gap-2">
                  {frequent.map((tag) => (
                    <TagChip key={tag.id} name={tag.name} onClick={() => setSearchParams({ tag: tag.id })} />
                  ))}
                </div>
              </section>
            )}
            {!recent.length && items.length > 0 && (
              <section aria-label="最近添加">
                <h2 className="mb-2 text-section text-ink-primary">最近添加</h2>
                <ResultRows rows={items.slice(0, 3).map(item => ({ item, matchedVia: categoryPath(categories, item.categoryId) }))}
                  iconOf={iconOf} />
              </section>
            )}
            {!recent.length && !items.length && (
              <EmptyState title="还没有物品" subtitle="新增后，就能按名称或位置查找" browseCategories />
            )}
            {recent.length > 0 && (
              <p className="text-secondary text-ink-tertiary">用空格组合关键词，如「书房 耳机」。</p>
            )}
          </div>
        )}

        {/* 有结果 */}
        {!activeTag && query.trim() && results.length > 0 && (
          <div className="pt-3">
            <p className="mb-3 text-secondary text-ink-secondary">
              <span className="num">{results.length}</span> 个结果
            </p>
            <ResultRows
              rows={results}
              iconOf={iconOf}
              onSelect={() => rememberQuery(query)}
            />
          </div>
        )}

        {/* 无结果 */}
        {!activeTag && query.trim() && query === input && results.length === 0 && (
          <div className="px-1 pt-5 text-center">
            <p role="status" className="text-section text-ink-primary">没有找到匹配的物品</p>
            <p className="mb-3 mt-1 text-secondary text-ink-tertiary">已搜索持有、心愿和处置物品</p>
            <Link to="/items/new" state={{itemBackground: location, initialName: query.trim()}}
              className="press-primary inline-flex min-h-12 items-center rounded-pill bg-accent px-5 text-secondary font-medium text-ink-inverse">用这个名称新增物品</Link>
          </div>
        )}
      </div>
    </div>
  )
}

function ResultRows({
  rows,
  iconOf,
  onSelect,
}: {
  rows: { item: Item; matchedVia: string }[]
  iconOf: (item: Item) => string
  onSelect?: () => void
}) {
  const location = useLocation()
  return (
    <div className="divide-y divide-line-inner overflow-hidden rounded-surface bg-surface shadow-card">
      {rows.map(({ item, matchedVia }) => {
        const explanation = item.containerPath
          ? matchedVia.split(' · ').filter(part => part !== '位置 ' + item.containerPath).join(' · ')
          : matchedVia
        return (
          <Link key={item.id} to={`/items/${item.id}`} state={{ itemBackground: location }}
            onClick={onSelect} className="block transition-colors press:bg-surface-sunken sm:hover:bg-surface-sunken">
            <ItemLine item={item} iconUrl={iconOf(item)} showStatus>
              {explanation && <p className="mt-1 text-caption text-ink-tertiary [overflow-wrap:anywhere]">{explanation}</p>}
            </ItemLine>
          </Link>
        )
      })}
    </div>
  )
}
