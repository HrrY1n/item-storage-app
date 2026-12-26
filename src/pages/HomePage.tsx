import { hasNativeItemTools, scanItemQRCode } from '../services/itemMedia'
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { CURRENCIES, CURRENCY_LABELS, type Currency } from '../domain/currency'
import { childrenOf } from '../domain/categoryTree'
import { formatCents, formatCentsCompact, parseDateToDayNumber, todayString } from '../domain/purchase'
import { categoryDistribution, dashboardStats, dailyCostOf, expiringWarranties, isOwned, WARRANTY_WARN_DAYS } from '../domain/lifecycle'
import { useCategories, useItemTagLinks, useItems, usePresetAssetMap, useTags } from '../features/data/hooks'
import { categoryNameOf, computeCategoryCounts, frequentTags, matchesListStatus, tagNamesOf } from '../features/data/viewModels'
import OverviewCamera from '../components/OverviewCamera'
import { EmptyCollection } from '../components/EmptyState'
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

function amount(cents: number, currency: Currency) {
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
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-item font-semibold">分类分布</h2>
      <div role="group" aria-label="分类层级" className="overview-segments">{(['root','leaf'] as const).map(level =>
        <button key={level} type="button" aria-pressed={group === level} onClick={() => {setGroup(level); setSelectedId('')}}>{level === 'root' ? '顶级分类' : '细分分类'}</button>
      )}</div>
    </div>
    {slices.length === 1 ? (
      <Link className="overview-only-category" to={'/categories/' + selected.categoryId}>
        <span className="min-w-0 [overflow-wrap:anywhere]">{selected.name}</span>
        <span className="num shrink-0 text-secondary text-ink-secondary">{selected.count} 件 <span aria-hidden>›</span></span>
      </Link>
    ) : selected ? <>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2" aria-live="polite">
        <div className="min-w-0"><Link className="press-text inline-flex min-h-11 items-center text-secondary text-ink-secondary [overflow-wrap:anywhere]" to={'/categories/'+selected.categoryId}>{selected.name} ›</Link>
          <p className="num text-caption text-ink-tertiary"><strong className="mr-1 text-section text-ink-primary">{selected.count}</strong> / {total} 件</p></div>
        <p className="num text-title-card" style={{color}}>{(100 * selected.ratio).toFixed(1)}%</p>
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
  // 保留全部有效期与前四条保修入口。同一物品只占一行，其保修日期也不重复计入余数。
  const expiryIds = new Set(upcoming.map(item => item.id))
  const warrantyById = new Map(expiring.map(({ item, info }) => [item.id, info]))
  const reminderItems = [...upcoming, ...expiring.slice(0, 4).map(({ item }) => item).filter(item => !expiryIds.has(item.id))]
  const moreWarranties = expiring.slice(4).filter(({ item }) => !expiryIds.has(item.id)).length
  const hasReminders = reminderItems.length > 0
  const wishes = items.filter(item => matchesListStatus(item, 'wishlist'))
  const popularTags = frequentTags(items, links, tags, 8)
  const pricedInCurrency = owned.filter(item => (item.currency ?? 'CNY') === currency)
  const daily = pricedInCurrency.some(item => dailyCostOf(item, today) !== null) ? stats.dailyTotalCents : null
  const hasAmounts = stats.totalInvestmentCents !== null || stats.saleProceedsCents !== null
  const showCurrency = currencies.length > 1 || currency !== 'CNY'
  const displayAmount = (cents: number) => hideAmounts ? '••••' : amount(cents, currency)
  const totalText = stats.totalInvestmentCents !== null ? displayAmount(stats.totalInvestmentCents) : null
  const weekly = daily === null || hideAmounts ? [] : Array.from({length:7}, (_, index) => {
    const date = new Date((day + index - 6) * 86400000).toISOString().slice(0,10)
    return pricedInCurrency.reduce((sum, item) => sum + (item.purchaseDate && item.purchaseDate <= date ? dailyCostOf(item, date) ?? 0 : 0), 0)
  })
  const weeklyPeak = Math.max(1, ...weekly)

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

  const counts = (
    <div className="overview-counts">
      <Link to="/search?all=1" aria-label={`共 ${items.length} 件物品`}>
        <span>全部物品</span><strong>{items.length}</strong><span className="sr-only">共 {items.length} 件物品</span>
      </Link>
      <Link to="/categories"><span>分类总数</span><strong>{categories.length}</strong></Link>
    </div>
  )

  return (
    <div className="page-content overview-page">
      <header className="overview-head">
        <h1 className="text-page-title text-ink-primary">概览</h1>
        <div className="overview-tools">
          <Link to="/calendar" aria-label="查看日历"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v5m10-5v5M3 11h18"/></svg></Link>
          {hasNativeItemTools() ? <button type="button" aria-label="扫描物品二维码" onClick={async () => {
            try {
              const id = await scanItemQRCode()
              if (!id) return
              if (items.some(item => item.id === id)) navigate('/items/'+encodeURIComponent(id), {state: {itemBackground: location}})
              else show('未找到这张二维码对应的物品')
            } catch (error) { show(error instanceof Error ? error.message : '无法识别二维码') }
          }}><svg viewBox="0 0 24 24"><path d="M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4m6 0h4a2 2 0 0 0 2-2v-4M7 12h10"/></svg></button> : <Link to="/categories" aria-label="分类"><svg viewBox="0 0 24 24"><rect x="7" y="7" width="14" height="13" rx="2"/><path d="m7 16-3 1.1-1.7-12L16 3.4l.5 3"/></svg></Link>}
          <Link to="/search" aria-label="搜索物品"><svg viewBox="0 0 24 24"><circle cx="10.4" cy="10.4" r="6.8"/><path d="m16 16 5 5"/></svg></Link>
          <Link to="/settings" aria-label="设置"><svg viewBox="0 0 24 24"><path d="m9 3-.6 2.1-2 .9-1.9-.8-2 3.5 1.6 1.5v2.7l-1.6 1.5 2 3.5 2-.8 2 1 .5 2h4l.7-2 2-1 1.9.8 2-3.5-1.5-1.5v-2.7l1.5-1.5-2-3.5-2 .8-2-1-.5-2z"/><circle cx="11.3" cy="11.6" r="3.1"/></svg></Link>
        </div>
      </header>
      <OverviewCamera covered={covered} categories={categories} />

      {items.length === 0 ? (
        <EmptyCollection overview />
      ) : (
        <>
          <section aria-label="持有概况" className="overview-asset-card">
            <div className="overview-hero" data-showcase={displayItems.length > 0}>
              <div className="overview-summary">
                {(hasAmounts || showCurrency) && <div className="overview-caption">
                  <h2>{totalText !== null ? '估算资产' : '物品概况'}</h2>
                  {(hasAmounts || currencies.length > 1) && <button type="button" className="grid h-11 w-11 shrink-0 place-items-center rounded-pill text-ink-secondary press:bg-surface-sunken" aria-label={hideAmounts ? '显示资产金额' : '隐藏资产金额'} aria-pressed={hideAmounts} onClick={() => setHideAmounts(!hideAmounts)}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{hideAmounts && <path d="m3 3 18 18"/>}</svg>
                  </button>}
                  {showCurrency && <label className="overview-currency">
                    <span aria-hidden="true">{currency}</span>
                    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m4 6 4 4 4-4"/></svg>
                    <select aria-label="资产统计币种" value={currency} onChange={event => setPreferredCurrency(event.target.value as Currency)}>
                      {currencies.map(code => <option key={code} value={code}>{CURRENCY_LABELS[code]} · {code}</option>)}
                    </select>
                  </label>}
                </div>}
                {totalText !== null ? <div className="overview-totals">
                  <strong className={totalText.length > 9 ? 'overview-long-value' : undefined}>{totalText}</strong>
                  {daily !== null && <div className="overview-daily">
                    <span className="inline-flex items-center gap-1.5">日均总价
                      {weekly.length > 0 && <span className="overview-week" role="img" aria-label="按当前持有物品估算的近七日日均成本">
                        {weekly.map((value,index) => <i key={index} style={{height: value > 0 ? (Math.max(8,100 * value / weeklyPeak) + '%') : '2px'}}/>)}
                      </span>}
                    </span>
                    <strong>{displayAmount(daily)}</strong>
                  </div>}
                </div> : counts}
              </div>
              {displayItems.length > 0 && <button type="button" className="overview-objects"
                aria-label="选择概览展示物品" aria-haspopup="dialog" aria-describedby="overview-selection"
                onClick={chooseDisplayItems}>
                <span className="overview-art">
                  {displayItems.map(item => <img key={item.id} src={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'}
                    className="overview-object" alt="" draggable={false} />)}
                </span>
                <span className="overview-edit" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m4 15 12-12a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-6 1 1-6Zm10-10 5 5"/>
                  </svg>
                </span>
                <span id="overview-selection" className="sr-only">{displayItems.map(item => item.name).join('、')}</span>
              </button>}
            </div>
            {totalText !== null && counts}
            {!hasReminders && <Link className="overview-clear" to="/calendar">
              <svg aria-hidden width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m12 2 8 3v7c0 5-8 10-8 10s-8-5-8-10V5z"/><path d="m8 12 3 3 5-7"/></svg>
              <span>暂无到期提醒</span>
              <span className="ml-auto shrink-0">查看日历 <span aria-hidden>›</span></span>
            </Link>}
          </section>

          {hasReminders && <section className="overview-reminders" aria-labelledby="overview-reminders-title">
            <div className="overview-subhead flex-wrap">
              <h2 id="overview-reminders-title">到期提醒</h2>
              {expiring.length > 0 && <button type="button" aria-label="关闭保修提醒" title="关闭这批保修提醒"
                className="ml-auto min-h-11 text-caption text-ink-secondary press:text-accent" onClick={dismissWarrantyReminders}>
                关闭本批保修提醒
              </button>}
              <Link to="/calendar">查看日历 <span aria-hidden>›</span></Link>
            </div>
            <div className="overview-alerts">
              {reminderItems.map(item => {
                const warranty = warrantyById.get(item.id)
                return <Link key={item.id} to={'/items/' + item.id} state={{ itemBackground: location }} className="overview-reminder">
                  <strong>{item.name}</strong>
                  <span className="num">
                    {expiryIds.has(item.id) && <span>有效期至 <time dateTime={item.expiresOn}>{item.expiresOn}</time></span>}
                    {warranty && <span role="group" aria-label="保修提醒" className="text-danger" title={warranty.detail}>
                      保修期至 <time dateTime={warranty.expiresAt}>{warranty.expiresAt}</time>
                    </span>}
                  </span>
                  <span aria-hidden className="text-ink-tertiary">›</span>
                </Link>
              })}
              {moreWarranties > 0 && <p className="px-4 pb-3 text-caption text-ink-secondary">另有 {moreWarranties} 件物品将在 {WARRANTY_WARN_DAYS} 天内过保</p>}
            </div>
          </section>}

          <section aria-labelledby="recent-items-title">
            <div className="overview-subhead"><h2 id="recent-items-title">最近添加</h2><Link to="/search?all=1">查看全部 <span aria-hidden>›</span></Link></div>
            <div className="recent-list">
              {recent.map(item => <ItemCard key={item.id} to={`/items/${item.id}`} name={item.name} item={item} today={today} summary
                iconUrl={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'} categoryName={categoryNameOf(categories,item.categoryId)}
                tagNames={tagNamesOf(item.id,links,tags)}/>)}
            </div>
          </section>

          <OverviewDistribution group={distributionGroup} setGroup={setDistributionGroup} slices={distributionSlices}/>
          {hasAmounts && <section className="overview-paper">
            <h2 className="text-item font-semibold">资产财务</h2>
            {stats.totalInvestmentCents !== null && stats.pricedOwnedCount > 0 && <dl className="overview-costs">
              <div><dt className="text-caption text-ink-tertiary">总实际成本</dt><dd className="num mt-1 text-section">{totalText}</dd></div>
              <div><dt className="text-caption text-ink-tertiary">平均实际成本</dt><dd className="num mt-1 text-section">{displayAmount(stats.totalInvestmentCents / stats.pricedOwnedCount)}</dd></div>
            </dl>}
            {stats.saleProceedsCents !== null && <p className="mt-3 text-secondary text-ink-secondary">累计出售回收 · <span className="num inline-block max-w-full [overflow-wrap:anywhere]">{hideAmounts ? '••••' : formatCents(stats.saleProceedsCents, currency)}</span></p>}
          </section>}
          <section className="overview-paper">
            <h2 className="text-item font-semibold">心愿清单</h2>
            {wishes.length ? wishes.slice(0,5).map(item => <Link key={item.id} className="press-row -mx-2 flex min-h-11 items-center justify-between gap-4 px-2" to={`/items/${item.id}`} state={{ itemBackground: location }}>
              <span className="min-w-0 truncate">{item.name}</span>
              {isOwned(item) && <span className="shrink-0 text-caption text-ink-tertiary">已持有</span>}
              {!!item.wishRating && <span className="shrink-0 text-caption text-danger">{item.wishRating}/5 ♥</span>}</Link>) :
              <p className="mt-3 text-secondary text-ink-secondary">暂无心愿物品</p>}
          </section>
          {popularTags.length > 0 && <section className="overview-paper">
            <SectionHeader title="常用标签"/><div className="flex flex-wrap gap-2">{popularTags.map(tag => <TagChip key={tag.id} name={tag.name} onClick={() => navigate(`/search?tag=${encodeURIComponent(tag.id)}`)}/>)}</div>
          </section>}
        </>
      )}
      <ModalSheet open={pickerOpen} label="选择概览展示物品" variant="picker" size="content" onClose={() => setPickerOpen(false)}>
        <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
          <button type="button" onClick={() => setPickerOpen(false)} className="sheet-action px-1 text-secondary text-ink-secondary">取消</button>
          <h2 tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">概览展示物品</h2>
          <button type="button" disabled={validDraft.length === 0} onClick={() => saveDisplayItems(validDraft)} className="sheet-action px-1 text-secondary font-medium text-accent disabled:text-ink-faint">完成</button>
        </header>
        <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-4 text-caption text-ink-tertiary">
          <p>{validDraft.length >= OVERVIEW_ITEMS_MAX ? '已选两件，可先取消一件' : '最多选两件，按选择顺序展示'}</p>
          <span className="num" role="status">{validDraft.length}/{OVERVIEW_ITEMS_MAX}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2" role="group" aria-label="持有中的物品">
          {owned.map(item => {
            const selected = validDraft.indexOf(item.id)
            return <button key={item.id} type="button" aria-pressed={selected >= 0} disabled={selected < 0 && validDraft.length >= OVERVIEW_ITEMS_MAX} className={`press-row mb-2 flex min-h-16 w-full items-center gap-3 rounded-card border px-3 py-2 text-left transition-colors disabled:opacity-40 ${selected >= 0 ? 'border-accent-line bg-accent-soft' : 'border-line bg-surface'}`}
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
          <button type="button" onClick={() => saveDisplayItems(null)} className="press-text min-h-11 px-4 text-secondary text-accent">恢复自动选择</button>
          <p className="text-caption text-ink-tertiary">选择仅在当前设备保存</p>
        </footer>
      </ModalSheet>
      {toast}
    </div>
  )
}
