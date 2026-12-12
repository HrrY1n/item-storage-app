import { Link, useLocation } from 'react-router'

interface Props {
  title: string
  subtitle?: string
  icon?: 'other' | 'gift' | 'filebox'
  createLabel?: string
  browseCategories?: boolean
  overview?: boolean
}

/** 概览和收纳共用第一件物品的入口。已有其他状态的物品时，只说明收纳为空。 */
export function EmptyCollection({ overview, hasOtherItems }: { overview?: boolean; hasOtherItems?: boolean }) {
  return (
    <EmptyState overview={overview} title={hasOtherItems ? '没有持有物品' : '还没有物品'}
      subtitle="给常用物品记个位置" createLabel="新增物品" />
  )
}

export default function EmptyState({ title, subtitle, icon = 'other', createLabel, browseCategories, overview }: Props) {
  const location = useLocation()
  const size = overview ? 132 : 104

  return (
    <div className={`empty-state mx-auto max-w-lg text-center ${overview ? 'pb-10 pt-12 sm:pt-24' : 'py-6 sm:py-12'}`}>
      <img className="mx-auto drop-shadow-[0_9px_9px_rgba(56,37,22,.14)]" src={`/icons/items/${icon}.webp`}
        alt="" width={size} height={size} draggable={false} />
      <h2 className={`text-ink-primary ${overview ? 'mt-4 text-title-card' : 'mt-3 text-section'}`}>{title}</h2>
      {subtitle && <p className="mt-2 text-secondary text-ink-secondary">{subtitle}</p>}
      {browseCategories && (
        <Link to="/categories" className="mt-1 inline-flex min-h-11 items-center px-4 text-secondary text-accent active:opacity-60">
          浏览分类 <span aria-hidden className="ml-1">›</span>
        </Link>
      )}
      {createLabel && (
        <Link to="/items/new" state={{ itemBackground: location }}
          className={`inline-flex min-h-12 items-center gap-2 rounded-pill bg-accent px-7 text-secondary font-medium text-ink-inverse motion-safe:transition-transform motion-safe:active:scale-[0.97] motion-reduce:active:brightness-90 ${overview ? 'mt-6' : 'mt-5'}`}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M12 5v14M5 12h14" />
          </svg>
          {createLabel}
        </Link>
      )}
    </div>
  )
}
