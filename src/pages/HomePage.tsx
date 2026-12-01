import { hasNativeItemTools, scanItemQRCode } from '../services/itemMedia'
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { CURRENCIES, CURRENCY_LABELS, type Currency } from '../domain/currency'
import { childrenOf } from '../domain/categoryTree'
import { formatCents, formatCentsCompact, parseDateToDayNumber, todayString } from '../domain/purchase'
import { categoryDistribution, dashboardStats, dailyCostOf, expiringWarranties, isOwned, WARRANTY_WARN_DAYS } from '../domain/lifecycle'
import { useCategories, useContainerPaths, useItemTagLinks, useItems, usePresetAssetMap, useTags } from '../features/data/hooks'
import { categoryNameOf, computeCategoryCounts, tagNamesOf } from '../features/data/viewModels'
import OverviewCamera from '../components/OverviewCamera'
import ItemCard from '../components/ItemCard'
import SectionHeader from '../components/SectionHeader'
import TagChip from '../components/TagChip'
import ModalSheet from '../components/ModalSheet'
import { useToast } from '../components/Toast'
import { useUpdateGuard } from '../features/pwa/PwaUpdateContext'
import { OVERVIEW_ITEMS_MAX, overviewDisplayItems, readOverviewItemIds, writeOverviewItemIds } from '../features/ui/overviewItems'
import './overview.css'
import { readDismissedWarranties, writeDismissedWarranties } from '../features/ui/warrantyReminders'

const chartColors = ['#a948d9', '#547cdf', '#12a78d', '#dd8932', '#cb5675', '#818346', '#54899b']

function amount(cents: number | null, currency: Currency) {
  if (cents === null) return '—'
  if (Math.abs(cents) > 9999999999) return formatCentsCompact(cents, currency)
  return (cents / 100).toLocaleString('zh-CN', { style: 'currency', currency, currencyDisplay: currency === 'CNY' ? 'narrowSymbol' : 'symbol', minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

function OverviewDistribution({ slices, group, setGroup }: {
  slices: ReturnType<typeof categoryDistribution>
  group: 'root' | 'leaf'
  setGroup: (group: 'root' | 'leaf') => void
}) {
  const [selectedId, setSelectedId] = useState('')
  const selected = slices.find(slice => slice.categoryId === selectedId) ?? slices[0]
  const total = slices.reduce((count, slice) => count + slice.count, 0)
  const color = chartColors[slices.indexOf(selected) % chartColors.length]
  return <section className="overview-paper" aria-label="分类分布">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="text-item font-semibold">分类分布</h2><p className="text-caption text-ink-tertiary">{total} 个</p></div>
      <div role="group" aria-label="分类层级" className="overview-segments">{(['root','leaf'] as const).map(level =>
        <button key={level} type="button" aria-pressed={group === level} onClick={() => {setGroup(level); setSelectedId('')}}>{level === 'root' ? '顶级分类' : '细分分类'}</button>
      )}</div>
    </div>
    {selected ? <>
      <div className="mt-4 flex items-end justify-between gap-2" aria-live="polite">
        <div><Link className="text-secondary text-ink-secondary" to={'/categories/'+selected.categoryId}>{selected.name} ›</Link>
          <p className="mt-1 text-caption text-ink-tertiary"><strong className="mr-1 text-[30px] font-semibold leading-tight text-ink-primary">{selected.count}</strong> / {total} 个</p></div>
        <p className="num text-[24px] font-semibold" style={{color}}>{(100 * selected.ratio).toFixed(1)}%</p>
      </div>
      <div className="overview-stack" aria-hidden="true">{slices.map((slice, index) =>
        <span key={slice.categoryId} style={{flexGrow:slice.count, backgroundColor:chartColors[index % chartColors.length], opacity:selected.categoryId === slice.categoryId ? 1 : .65}} />
      )}</div>
      <div className="overview-legend" role="group" aria-label="选择统计分类">{slices.map((slice, index) =>
        <button key={slice.categoryId} type="button" aria-pressed={selected.categoryId === slice.categoryId} onClick={() => setSelectedId(slice.categoryId)}>
          <i aria-hidden style={{backgroundColor: chartColors[index % chartColors.length]}}/><span>{slice.name}</span><span className="ml-auto num text-ink-secondary">{slice.count}</span>
        </button>)}</div>
    </> : <p className="py-5 text-secondary text-ink-secondary">暂无持有中的物品</p>}
  </section>
}

export default function HomePage({ covered = false }: { covered?: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const paths = useContainerPaths()
  const [hideAmounts, setHideAmounts] = useState(false)
  const [preferredCurrency, setPreferredCurrency] = useState<Currency>('CNY')
  const [distributionGroup, setDistributionGroup] = useState<'root' | 'leaf'>('leaf')
  const items = useItems()
  const categories = useCategories()
  const tags = useTags()
  const links = useItemTagLinks()
  const assetMap = usePresetAssetMap()
  const [chosenIds, setChosenIds] = useState(readOverviewItemIds)
  const [dismissedWarranties, setDismissedWarranties] = useState(readDismissedWarranties)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [draftIds, setDraftIds] = useState<string[]>([])
  const { toast, show } = useToast()
  useUpdateGuard(pickerOpen, 'overview-items')

  if (!items || !categories || !tags || !links || !assetMap) {
    return <div className="pt-[calc(24px+env(safe-area-inset-top))]" />
  }

  const today = todayString()
  const currencies = CURRENCIES.filter(code => items.some(item => (item.currency ?? 'CNY') === code))
  const currency = currencies.includes(preferredCurrency) ? preferredCurrency : currencies[0] ?? 'CNY'
  const stats = dashboardStats(items, categories, today, currency)
  const distribution = categoryDistribution(items, categories)
  const reminders = expiringWarranties(items, today)
  const expiring = reminders.filter(({ item, info }) => dismissedWarranties[item.id] !== info.expiresAt)
  const recent = items.slice(0, 6)
  const roots = childrenOf(categories, null)
  const owned = items.filter(isOwned)
  const displayItems = overviewDisplayItems(items, chosenIds)
  const validDraft = draftIds.filter(id => owned.some(item => item.id === id))
  const categoryCounts = computeCategoryCounts(owned, categories)
  const distributionSlices = distributionGroup === 'leaf' ? distribution : roots
    .map(cat => ({categoryId: cat.id, name: cat.name, count: categoryCounts.get(cat.id) ?? 0, ratio: (categoryCounts.get(cat.id) ?? 0) / Math.max(1,owned.length)}))
    .filter(slice => slice.count > 0).sort((a,b) => b.count - a.count || a.name.localeCompare(b.name))
  const day = parseDateToDayNumber(today)!
  const upcoming = owned.filter(item => {
    const expiry = item.expiresOn ? parseDateToDayNumber(item.expiresOn) : null
    return expiry !== null && expiry >= day && expiry <= day + 30
  }).sort((a,b) => a.expiresOn!.localeCompare(b.expiresOn!))
  const wishes = items.filter(item => item.status === 'wishlist' || (item.wishRating ?? 0) > 0)
  const pricedInCurrency = owned.filter(item => (item.currency ?? 'CNY') === currency)
  const dailyCosts = pricedInCurrency.map(item => dailyCostOf(item, today)).filter((value): value is number => value !== null)
  const daily = dailyCosts.length ? stats.dailyTotalCents : null
  const totalText = amount(stats.totalInvestmentCents, currency)
  const dailyText = amount(daily, currency)
  const weekly = Array.from({length:7}, (_, index) => {
    const date = new Date((day + index - 6) * 86400000).toISOString().slice(0,10)
    return pricedInCurrency.reduce((sum, item) => sum + (item.purchaseDate && item.purchaseDate <= date ? dailyCostOf(item, date) ?? 0 : 0), 0)
  })
  const weeklyPeak = Math.max(1, ...weekly)
  const containerItems = owned.filter(item => Boolean(item.containerPath)).length

  const chooseDisplayItems = () => {
    setDraftIds(displayItems.map(item => item.id))
    setPickerOpen(true)
  }
  const saveDisplayItems = (ids: string[] | null) => {
    const persisted = writeOverviewItemIds(ids)
    setChosenIds(ids)
    setPickerOpen(false)
    if (!persisted) show('已应用，但未能记住选择；刷新后可能恢复默认', 3500)
  }
  const dismissWarrantyReminders = () => {
    const dismissed = Object.fromEntries(reminders.map(({ item, info }) => [item.id, info.expiresAt]))
    setDismissedWarranties(dismissed)
    if (!writeDismissedWarranties(dismissed)) show('已关闭提醒，但未能记住；刷新后可能再次显示', 3500)
  }

  return (
    <div className="page-content overview-page">
      <header className="overview-head">
        <div className="min-w-0"><p className="text-[11px] font-semibold tracking-[.09em] text-ink-tertiary">物品库</p><h1 className="text-[31px] font-bold leading-tight text-ink-primary">概览</h1></div>
        <div className="overview-tools">
          <Link to="/categories" aria-label="分类"><svg viewBox="0 0 24 24"><rect x="7" y="7" width="14" height="13" rx="2"/><path d="m7 16-3 1.1-1.7-12L16 3.4l.5 3"/></svg></Link>
          {hasNativeItemTools() ? <button type="button" aria-label="扫描物品二维码" onClick={async () => {
            try {
              const id = await scanItemQRCode()
              if (!id) return
              if (items.some(item => item.id === id)) navigate('/items/'+encodeURIComponent(id), {state: {itemBackground: location}})
              else show('物品库中没有这张二维码对应的物品')
            } catch (error) { show(error instanceof Error ? error.message : '无法识别二维码') }
          }}><svg viewBox="0 0 24 24"><path d="M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4m6 0h4a2 2 0 0 0 2-2v-4M7 12h10"/></svg></button> : <Link to="/calendar" aria-label="查看日历"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v5m10-5v5M3 11h18"/></svg></Link>}
          <Link to="/search" aria-label="搜索物品"><svg viewBox="0 0 24 24"><circle cx="10.4" cy="10.4" r="6.8"/><path d="m16 16 5 5"/></svg></Link>
          <Link to="/settings" aria-label="设置"><svg viewBox="0 0 24 24"><path d="m9 3-.6 2.1-2 .9-1.9-.8-2 3.5 1.6 1.5v2.7l-1.6 1.5 2 3.5 2-.8 2 1 .5 2h4l.7-2 2-1 1.9.8 2-3.5-1.5-1.5v-2.7l1.5-1.5-2-3.5-2 .8-2-1-.5-2z"/><circle cx="11.3" cy="11.6" r="3.1"/></svg></Link>
        </div>
      </header>
      <OverviewCamera covered={covered} categories={categories} />

      {items.length === 0 ? (
        <div className="mx-auto max-w-lg pb-10 pt-16 text-center sm:pt-24">
          <EmptyPlinthHero />
          <h2 className="mt-8 text-title-card text-ink-primary">还没有物品</h2>
          <p className="mx-auto mt-3 text-body text-ink-tertiary">0 件物品</p>
          <Link to="/items/new" state={{ itemBackground: location }} className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-pill bg-ink-solid px-7 text-secondary font-medium text-ink-inverse transition-transform active:scale-[0.97]">
            <span aria-hidden className="text-xl">＋</span>添加物品
          </Link>
        </div>
      ) : (
        <>
          <section aria-label="持有概况" className="overview-assets overview-asset-card">
            <div className="flex items-center justify-between"><div className="flex items-center gap-3"><h2 className="text-secondary text-ink-secondary">估算资产</h2>
                {(currencies.length > 1 || currency !== 'CNY') && <select aria-label="资产统计币种" className="overview-currency" value={currency} onChange={event => setPreferredCurrency(event.target.value as Currency)}>
                  {currencies.map(code => <option key={code} value={code}>{CURRENCY_LABELS[code]} · {code}</option>)}</select>}</div>
              <button type="button" className="grid h-11 w-11 place-items-center" aria-label={hideAmounts ? '显示资产金额' : '隐藏资产金额'} aria-pressed={hideAmounts} onClick={() => setHideAmounts(!hideAmounts)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{hideAmounts && <path d="m3 3 18 18"/>}</svg></button></div>
            <div className="overview-totals">
              <div><p>总价值</p><strong className={totalText.length > 9 ? 'overview-long-value' : undefined}>{hideAmounts ? '••••' : totalText}</strong></div>
              <div><p>日均总价</p><strong>{hideAmounts ? '••••' : dailyText}</strong>
                {!hideAmounts && daily !== null && <div className="overview-week" role="img" aria-label="按当前持有物品估算的近七日日均成本">
                  {weekly.map((value,index) => <i key={index} style={{height: value > 0 ? (Math.max(8,100 * value / weeklyPeak) + '%') : '2px'}}/>)}</div>}
              </div>
            </div>
            <div className="overview-counts">
              <Link to="/items" aria-label={`共 ${items.length} 件物品`}><span>⬡ &nbsp;总物品</span><strong>{items.length}</strong><span className="sr-only">共 {items.length} 件物品</span></Link>
              <Link to="/containers"><span>▣ &nbsp;总容器</span><strong>{paths?.length ?? 0}</strong></Link>
            </div>
          </section>

          <div className="overview-subhead"><h2>到期提醒</h2><Link to="/calendar">查看全部 ↗</Link></div>
          {upcoming.map(item => <Link key={item.id} to={'/items/'+item.id} state={{itemBackground: location}} className="overview-reminder mb-2">
            <span aria-hidden="true">◷</span><div><strong>{item.name}</strong><p>{item.expiresOn} 到期</p></div></Link>)}
          {!expiring.length && !upcoming.length && <div className="overview-reminder"><span aria-hidden="true">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m12 2 8 3v7c0 5-8 10-8 10s-8-5-8-10V5z"/><path d="m8 12 3 3 5-7"/></svg></span>
            <div><strong>所有物品状态都很棒</strong><p>没有即将到期的物品</p></div></div>}
          {expiring.length > 0 && (
            <section aria-label="保修提醒" className="mt-3 flex items-start gap-2 rounded-card border border-line bg-danger-soft py-1 pl-4 pr-1">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <p className="text-caption text-danger"><span className="num">{expiring.length}</span> 件物品将在 {WARRANTY_WARN_DAYS} 天内过保</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {expiring.slice(0, 4).map(({ item, info }) => (
                    <Link key={item.id} to={`/items/${item.id}`} state={{ itemBackground: location }} className="inline-flex min-h-11 items-center gap-1.5 text-caption text-ink-secondary underline decoration-line-strong underline-offset-4 hover:text-danger">
                      <span className="max-w-[120px] truncate">{item.name}</span><span className="num text-ink-tertiary">{info.detail}</span>
                    </Link>
                  ))}
                  {expiring.length > 4 && <span className="num text-caption text-danger">+{expiring.length - 4}</span>}
                </div>
              </div>
              <button type="button" aria-label="关闭保修提醒" title="关闭这批提醒" onClick={dismissWarrantyReminders} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-pill text-ink-secondary transition-colors hover:text-ink-primary active:bg-surface-sunken">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </section>
          )}

          <OverviewDistribution group={distributionGroup} setGroup={setDistributionGroup} slices={distributionSlices}/>
          <section className="overview-paper">
            <h2 className="text-item font-semibold">资产财务</h2>
            <dl className="my-4 grid grid-cols-2 divide-x divide-line">
              <div><dt className="text-caption text-ink-tertiary">总实际成本</dt><dd className="num mt-1 text-section">{hideAmounts ? '••••' : totalText}</dd></div>
              <div className="pl-4"><dt className="text-caption text-ink-tertiary">平均实际成本</dt><dd className="num mt-1 text-section">{hideAmounts ? '••••' : amount(stats.pricedOwnedCount && stats.totalInvestmentCents !== null ? stats.totalInvestmentCents / stats.pricedOwnedCount : null, currency)}</dd></div>
            </dl>
            {stats.saleCount > 0 && <p className="text-secondary text-ink-secondary">累计出售回收 · {hideAmounts ? '••••' : formatCents(stats.saleProceedsCents ?? 0, currency)}</p>}
          </section>
          <div className="overview-subhead"><h2>容器使用率</h2><Link to="/containers">查看全部 ↗</Link></div>
          <Link to="/containers" className="overview-reminder"><span aria-hidden="true">▣</span><div>
            <strong>{paths?.length ? `${containerItems} 件已归入容器` : '暂无容器数据'}</strong><p>{paths?.length ? `共 ${paths.length} 个容器` : '创建容器后可查看使用情况'}</p></div></Link>
          <div className="overview-subhead"><h2 id="recent-items-title">最近添加</h2><Link to="/items">查看全部 ↗</Link></div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            {recent.map(item => <ItemCard key={item.id} to={`/items/${item.id}`} name={item.name} item={item} today={today} summary
              iconUrl={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'} categoryName={categoryNameOf(categories,item.categoryId)}
              tagNames={tagNamesOf(item.id,links,tags)}/>)}
          </div>
          <section className="overview-paper">
            <h2 className="text-item font-semibold">心愿清单</h2>
            {wishes.length ? wishes.slice(0,5).map(item => <Link key={item.id} className="flex min-h-11 items-center justify-between gap-4" to={`/items/${item.id}`} state={{ itemBackground: location }}>
              <span>{item.name}</span>{!!item.wishRating && <span className="text-caption text-danger">{item.wishRating}/5 ♥</span>}</Link>) :
              <p className="mt-3 text-secondary text-ink-secondary">暂无心愿物品</p>}
          </section>
          {displayItems.length > 0 && <section className="overview-paper" aria-label="展示物品">
            <div className="flex items-center justify-between"><h2 className="text-item font-semibold">展示物品</h2>
              <button type="button" aria-label="选择概览展示物品" className="min-h-11 text-secondary text-accent" onClick={chooseDisplayItems}>选择物品</button></div>
            <div className="mt-1 grid grid-cols-2 gap-3">{displayItems.map(item => <Link key={item.id} to={`/items/${item.id}`} state={{ itemBackground: location }}
              className="flex min-h-14 items-center gap-2 rounded-control bg-surface-sunken px-2"><img src={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'} alt="" className="h-11 w-11 object-contain"/><span className="min-w-0 truncate text-secondary">{item.name}</span></Link>)}</div>
          </section>}
          {tags.length > 0 && <section className="overview-paper">
            <SectionHeader title="常用标签"/><div className="flex flex-wrap gap-2">{tags.slice(0,8).map(tag => <TagChip key={tag.id} name={tag.name} onClick={() => navigate(`/search?tag=${tag.id}`)}/>)}</div>
          </section>}
        </>
      )}
      <ModalSheet open={pickerOpen} label="选择概览展示物品" variant="picker" size="content" onClose={() => setPickerOpen(false)}>
        <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
          <button type="button" onClick={() => setPickerOpen(false)} className="min-h-11 px-1 text-secondary text-ink-secondary">取消</button>
          <h2 tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">展示物品</h2>
          <button type="button" disabled={validDraft.length === 0} onClick={() => saveDisplayItems(validDraft)} className="min-h-11 px-1 text-secondary font-medium text-accent disabled:text-ink-faint">完成</button>
        </header>
        <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-4 text-caption text-ink-tertiary">
          <p>{validDraft.length >= OVERVIEW_ITEMS_MAX ? '已选两件，可先取消一件' : '最多选两件，按选择顺序展示'}</p>
          <span className="num" role="status">{validDraft.length}/{OVERVIEW_ITEMS_MAX}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2" role="group" aria-label="持有中的物品">
          {owned.map(item => {
            const selected = validDraft.indexOf(item.id)
            return <button key={item.id} type="button" aria-pressed={selected >= 0} disabled={selected < 0 && validDraft.length >= OVERVIEW_ITEMS_MAX} className={`mb-2 flex min-h-20 w-full items-center gap-3 rounded-card border p-3 text-left transition-colors disabled:opacity-40 ${selected >= 0 ? 'border-accent-line bg-accent-soft' : 'border-line bg-surface'}`}
              onClick={() => setDraftIds(ids => {
                const valid = ids.filter(id => owned.some(item => item.id === id))
                return valid.includes(item.id) ? valid.filter(id => id !== item.id) : valid.length < OVERVIEW_ITEMS_MAX ? [...valid, item.id] : valid
              })}>
              <img src={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'} alt="" className="h-12 w-12 shrink-0 rounded-control object-contain" draggable={false} />
              <span className="min-w-0 flex-1"><span className="block truncate text-item text-ink-primary">{item.name}</span><span className="mt-1 block truncate text-caption text-ink-tertiary">{categoryNameOf(categories, item.categoryId)}</span></span>
              <span aria-hidden className={`num flex h-6 w-6 shrink-0 items-center justify-center rounded-pill border text-caption ${selected >= 0 ? 'border-accent bg-accent text-ink-inverse' : 'border-line-strong text-ink-faint'}`}>{selected >= 0 ? selected + 1 : ''}</span>
            </button>
          })}
          {owned.length === 0 && <p className="px-2 py-8 text-center text-secondary text-ink-tertiary">暂无持有中的物品</p>}
        </div>
        <footer className="shrink-0 border-t border-line px-5 pb-[calc(12px+env(safe-area-inset-bottom))] pt-2 text-center">
          <button type="button" onClick={() => saveDisplayItems(null)} className="min-h-11 px-4 text-secondary text-accent">恢复自动选择</button>
          <p className="text-caption text-ink-tertiary">选择仅在当前设备保存</p>
        </footer>
      </ModalSheet>
      {toast}
    </div>
  )
}

function EmptyPlinthHero() {
  return (
    <svg width="188" height="132" viewBox="0 0 188 132" fill="none" className="mx-auto text-ink-faint" aria-hidden>
      <ellipse cx="94" cy="112" rx="54" ry="7" className="fill-ink-primary opacity-[0.06]" />
      <path d="M42 96h104M50 96v26M138 96v26" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="94" cy="54" r="27" className="stroke-accent" strokeWidth="1.4" strokeDasharray="3 7" strokeLinecap="round" opacity="0.8" />
      <circle cx="94" cy="54" r="3.4" className="fill-accent" />
    </svg>
  )
}
