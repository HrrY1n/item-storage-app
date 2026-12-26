import { useEffect, useRef, useState, type ReactNode } from 'react'
import './itemDetail.css'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { useItemPanel } from '../components/ItemPanel'
import { useHeaderCollapse } from '../features/ui/useHeaderCollapse'
import { useCategories, useItem, useItemTagLinks, usePresetAssetMap, useTags } from '../features/data/hooks'
import { itemRepository } from '../db/repositories/itemRepository'
import { CURRENCY_SYMBOLS } from '../domain/currency'
import DetailMenu, { DetailMenuItem } from '../components/DetailMenu'
import { categoryPath } from '../domain/categoryTree'
import { calculateTotalCostCents, formatCents, formatPurchaseDate, platformLabel, todayString } from '../domain/purchase'
import { dailyCostOf, DISPOSAL_METHOD_LABELS, effectiveCostCents, isDisposed, isOwned, isWishlist, ownershipDaysOf, statusOf, warrantyInfo, warrantyProgressOf } from '../domain/lifecycle'
import { matchRecognitionCategory } from '../domain/recognition'
import type { Asset, Category, Item, Tag } from '../domain/types'
import { detailDraft, buildDetailInput, latestPurchaseDate, validateDetailDraft, type DetailDraft } from '../features/ui/detailDraft'
import { detailSections, loadDetailLayout, persistDetailLayout, type DetailLayout, type DetailSection } from '../features/ui/detailLayout'
import DetailLayoutSheet from '../components/DetailLayoutSheet'
import DetailShareSheet from '../components/DetailShareSheet'
import DetailDraftGuard from '../components/DetailDraftGuard'
import { DetailPurchaseFields, DetailTagFields, DetailUsageFields, editInput } from '../components/DetailEditFields'
import ItemMediaEditor, { useDraftMedia } from '../components/ItemMediaEditor'
import AiRecognitionSheet from '../components/AiRecognitionSheet'
import { hasNativeItemTools, playItemHaptic } from '../services/itemMedia'
import ModalSheet from '../components/ModalSheet'
import PageHeader from '../components/PageHeader'
import ItemLocation from '../components/ItemLocation'
import TagChip from '../components/TagChip'
import { ObjectPlate } from '../components/ItemCard'
import EmptyState from '../components/EmptyState'
import ConfirmDialog from '../components/Dialogs'
import { StatusChip, WarrantyChip } from '../components/StatusChip'
import WarrantyInput from '../components/WarrantyInput'
import DisposalSheet, { type DisposalResult } from '../components/DisposalSheet'
import ConvertToOwnedSheet, { type PurchaseInput } from '../components/ConvertToOwnedSheet'
import { useToast } from '../components/Toast'

function Spec({ label, children }: { label: string; children: ReactNode }) {
  return <div className="detail-spec flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
    <span className="text-secondary text-ink-secondary">{label}</span>
    <span className="num ml-auto min-w-0 text-right text-body text-ink-primary [overflow-wrap:anywhere]">{children}</span>
  </div>
}

const menuAction = 'press-row flex min-h-12 w-full items-center justify-between px-2 text-left text-body'
const headerAction = 'min-h-11 min-w-11 whitespace-nowrap rounded-pill px-2 min-[360px]:px-3.5 text-body font-semibold text-accent press:bg-accent-soft disabled:opacity-40'
const bottomAction = 'min-h-12 rounded-control border border-line bg-surface px-3 text-secondary font-medium press:opacity-60'
type Sheet = 'menu' | 'layout' | 'share' | 'qr' | 'delete' | 'disposal' | 'convert' | 'ai' | 'photo' | 'components' | 'retire' | 'restore' | null

function timelineOf(item: Item) {
  const events = [
    { label: '创建物品', time: item.createdAt },
    ...(item.purchaseDate ? [{ label: '购入', time: item.purchaseDate }] : []),
    ...(isDisposed(item) && item.disposedAt ? [{ label: '处置', time: item.disposedAt }] : []),
    ...(item.createdAt !== item.updatedAt ? [{ label: '最近更新', time: item.updatedAt }] : []),
  ]
  const timeOf = (date: string) => new Date(date.length === 10 ? date + 'T00:00:00' : date).valueOf()
  return events.sort((a,b) => timeOf(b.time) - timeOf(a.time))
}

export default function ItemDetailPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const legacyEdit = location.pathname.endsWith('/edit')
  const editing = legacyEdit || new URLSearchParams(location.search).get('edit') === '1'
  const item = useItem(id)
  const categories = useCategories()
  const tags = useTags()
  const links = useItemTagLinks()
  const assetMap = usePresetAssetMap()
  const ready = !!(categories && tags && links && assetMap && item !== undefined)
  const leaveEdit = () => {
    if (!legacyEdit && location.state?.enteredDetailEdit && window.history.state?.idx > 0) navigate(-1)
    else navigate('/items/' + id, { replace: true, state: location.state })
  }
  const close = () => {
    if (editing && !legacyEdit && location.state?.enteredDetailEdit) {
      if (window.history.state?.idx >= 2) navigate(-2)
      else navigate('/items', { replace: true })
      return
    }
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate('/items', { replace: true })
  }
  const { panel, active, entering } = useItemPanel(editing ? leaveEdit : close, ready)
  if (!ready || entering) return <p className="px-5 py-10 text-secondary text-ink-tertiary" role="status">正在载入物品…</p>
  if (!item) return <><PageHeader title="物品详情" onBack={close} /><EmptyState title="物品不存在" subtitle="它可能已经被删除" /></>
  return <ItemRecord key={item.id} item={item} categories={categories} tags={tags} assetMap={assetMap}
    tagIds={links.filter(link => link.itemId === item.id).map(link => link.tagId)} panel={panel} active={active}
    editing={editing} onEdit={() => navigate({ pathname: location.pathname, search: '?edit=1' }, { state: { ...location.state, enteredDetailEdit: true } })}
    onRead={leaveEdit} onClose={close} />
}

function ItemRecord({ item, categories, tags, tagIds, assetMap, panel, active, editing, onEdit, onRead, onClose }: {
  item: Item; categories: Category[]; tags: Tag[]; tagIds: string[]; assetMap: Map<string,string>
  panel: boolean; active: boolean; editing: boolean; onEdit: () => void; onRead: () => void; onClose: () => void
}) {
  const [layout, setLayout] = useState(loadDetailLayout)
  const [sheet, setSheet] = useState<Sheet>(null)
  const lifecycleVersion = useRef(item.updatedAt)
  const beginLifecycle = (action: 'disposal' | 'retire' | 'convert' | 'restore') => {
    lifecycleVersion.current = item.updatedAt
    setSheet(action)
  }
  const recordNode = useRef<HTMLDivElement>(null)
  const detailTitle = useRef<HTMLHeadingElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const previousMode = useRef(editing)
  const { toast, show, dismiss } = useToast()
  useEffect(() => {
    if (editing === previousMode.current) return
    previousMode.current = editing
    // 连续保存再编辑时，收起上一轮提示，避免盖住滚动定位后的输入框。
    if (editing) dismiss()
    const stickyTitle = recordNode.current?.querySelector<HTMLHeadingElement>('header h1[aria-hidden="false"]')
    const title = stickyTitle ?? detailTitle.current
    title?.focus({ preventScroll: true })
  }, [editing, dismiss])
  const pendingSection = useRef<DetailSection | null>(null)
  const [selectedPhoto, setSelectedPhoto] = useState('')
  const [session, setSession] = useState<{ base: DetailDraft; draft: DetailDraft } | null>(null)
  const [pendingAssets, setPendingAssets] = useState<Asset[]>([])
  const [mediaBusy, setMediaBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const committed = useRef(false)
  const { sentinelRef, collapsed } = useHeaderCollapse<HTMLDivElement>()
  const draftUrls = useDraftMedia(pendingAssets)
  if (editing && !session) {
    const base = detailDraft(item, tagIds)
    setSession({ base, draft: base })
    committed.current = false
  } else if (!editing && session) {
    setSession(null)
    setPendingAssets([])
    setMediaBusy(false)
  }
  const draft = editing ? session?.draft : undefined
  const patch = (change: Partial<DetailDraft>) => setSession(current => current && ({ ...current, draft: { ...current.draft, ...change } }))
  useEffect(() => {
    if (!editing || !draft || !pendingSection.current) return
    const id = pendingSection.current
    pendingSection.current = null
    const section = id === 'photos' ? recordNode.current?.querySelector('.item-media-editor')
      : recordNode.current?.querySelector('[data-record-section="'+id+'"]')
    section?.scrollIntoView({ block: 'start' })
  }, [editing, draft])
  const dirty = !!(session && JSON.stringify(session.base) !== JSON.stringify(session.draft))
  const changeLayout = (next: DetailLayout) => {
    setLayout(next)
    if (!persistDetailLayout(next)) show('本次布局已生效，无法记住此偏好')
  }
  const run = async (operation: () => Promise<void>) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try { await operation() }
    catch (error) { show(error instanceof Error ? error.message : '操作失败，请重试') }
    finally { setBusy(false); working.current = false }
  }
  const save = () => {
    if (!draft || !session || mediaBusy) return
    const error = validateDetailDraft(draft, item)
    if (error) {
      if (draft.newTagName.trim()) recordNode.current?.querySelector('input[aria-label="新建标签"]')?.scrollIntoView({ block: 'center' })
      show(error)
      return
    }
    void run(async () => {
      // 未动过的草稿字段从最新记录重取，保留编辑期间其他操作提交的数据。
      const latest = await itemRepository.getActive(item.id)
      if (!latest) throw new Error('物品已删除')
      const current = detailDraft(latest, await itemRepository.tagIdsOf(item.id))
      const changes = Object.fromEntries(Object.entries(draft).filter(([key,value]) => JSON.stringify(value) !== JSON.stringify(session.base[key as keyof DetailDraft])))
      const merged = { ...current, ...changes }
      const message = validateDetailDraft(merged, latest)
      if (message) throw new Error(message)
      await itemRepository.update(item.id, buildDetailInput(latest, merged, pendingAssets))
      playItemHaptic('success')
      committed.current = true
      show('已保存')
      onRead()
    })
  }
  const quantity = item.quantity ?? 1
  const today = todayString()
  const preview = draft ? { ...item, ...buildDetailInput(item, draft, []) } : item
  const gross = calculateTotalCostCents(preview.purchasePriceCents, preview.additionalCostCents, preview.quantity, preview.purchasePriceIsTotal)
  const money = (value: number) => formatCents(value, preview.currency)
  const net = effectiveCostCents(preview)
  const daily = dailyCostOf(preview, today)
  const days = ownershipDaysOf(preview, today)
  const sold = isDisposed(item) && item.disposalMethod === 'sold' && item.salePriceCents !== null
  const metrics = [
    ...(days != null ? [{ label: isDisposed(item) ? '实际持有天数' : '持有天数', value: days+' 天' }] : []),
    ...(net != null ? [{ label: sold ? '实际持有成本' : '总投入', value: money(net) }] : []),
    ...(daily != null ? [{ label: sold ? '实际日均成本' : '日均成本', value: money(daily) }] : []),
  ]
  const heroMetrics = metrics.length > 0 && !isWishlist(item) && <div className="detail-metrics border-t border-hero-line py-3" data-stacked={metrics.length === 1 || metrics.some(m => m.value.length > 9)}>
    {metrics.map(metric => <div key={metric.label}>
      <p className="num text-item font-semibold">{metric.value}</p>
      <p className="text-caption text-ink-tertiary">{metric.label}</p>
    </div>)}
  </div>
  const warranty = warrantyInfo(item.warrantyExpiresAt, today)
  const progress = warrantyProgressOf(item, today)
  const coverId = draft?.iconAssetId ?? item.iconAssetId
  const icon = draftUrls.get(coverId) ?? assetMap.get(coverId) ?? '/icons/items/other.webp'
  // 仅本机文件有 Blob 地址。云同步来的缺图引用仍显示默认图标，不放大占位图。
  const hasPhotoCover = icon.startsWith('blob:')
  const categoryName = categoryPath(categories, item.categoryId)
  const categoryRow = categoryName && <Link to={'/categories/'+item.categoryId}
    className="detail-spec flex min-h-11 items-center gap-2 py-2 press:opacity-60">
    <span className="shrink-0 text-secondary text-ink-secondary">分类</span>
    <span className="min-w-0 flex-1 text-right text-body [overflow-wrap:anywhere]">{categoryName}</span>
    <span className="detail-select-chevron" aria-hidden />
  </Link>
  const complete = () => setSheet(null)
  const action = (callback: () => void) => { complete(); callback() }
  const adjustQuantity = (delta: number) => void run(() => itemRepository.adjustQuantity(item.id, delta))
  const handleDisposal = async (r: DisposalResult) => {
    await itemRepository.dispose(item.id, r, lifecycleVersion.current)
    complete()
    show('已记录处置')
  }
  const convert = async (input: PurchaseInput) => {
    await itemRepository.convertToOwned(item.id, input, lifecycleVersion.current)
    complete()
    show('已转为持有')
  }
  const remove = () => {
    complete()
    void run(async () => { await itemRepository.softDelete(item.id); onClose() })
  }
  const photos = item.photoAssetIds ?? []
  const viewPhoto = (id: string) => { setSelectedPhoto(id); setSheet('photo') }
  const sections: Record<DetailSection, ReactNode> = {
    purchase: draft ? <DetailPurchaseFields disposed={isDisposed(item)} draft={draft} patch={patch} categories={categories} maxPurchaseDate={latestPurchaseDate(item, today)} /> : <>
      {categoryRow}
      {item.purchasePriceCents != null && <Spec label={item.purchasePriceIsTotal ? '购买总价' : '购买单价'}>{money(item.purchasePriceCents)}</Spec>}
      <Spec label="数量">{quantity}</Spec>
      {quantity > 1 && !item.purchasePriceIsTotal && item.purchasePriceCents != null && <Spec label="购买小计">{money(quantity * item.purchasePriceCents)}</Spec>}
      {item.additionalCostCents != null && <Spec label="附加花费（计入）"><span className="text-[var(--color-warranty-elapsed)]">{money(item.additionalCostCents)}</span></Spec>}
      {gross != null && <Spec label="总投入">{money(gross)}</Spec>}
      {item.purchaseDate && <Spec label="购入时间">{formatPurchaseDate(item.purchaseDate)}</Spec>}
      {item.purchasePlatform && <Spec label="购买来源">{platformLabel(item.purchasePlatform)}</Spec>}
      {!!item.expiresOn && <Spec label="物品到期日">{formatPurchaseDate(item.expiresOn)}</Spec>}
      {!!item.wishRating && <Spec label="心愿程度"><span className="text-danger">{'♥'.repeat(item.wishRating)}</span> {item.wishRating}/5</Spec>}
    </>,
    usage: draft ? <DetailUsageFields value={draft.usageCount} onChange={usageCount => patch({ usageCount })} /> : item.usageCount != null && <>
      <Spec label="使用次数">{item.usageCount}</Spec>
      {item.usageCount > 0 && gross != null && <Spec label="按次成本">{money(gross / item.usageCount)}</Spec>}
    </>,
    warranty: draft ? <WarrantyInput purchaseDate={draft.date} value={draft.warranty} onChange={warranty => patch({ warranty })} />
      : warranty && isOwned(item) && <>
        <div className="flex items-center justify-between"><span className="text-body">{warranty.detail}</span><WarrantyChip item={item} today={today} /></div>
        <Spec label="保修到期日">{formatPurchaseDate(warranty.expiresAt)}</Spec>
        {progress?.ratio != null && <progress className="mt-2 h-1.5 w-full accent-[var(--color-success)]" value={progress.ratio} max={1} aria-label="剩余保修比例" />}
      </>,
    expenses: draft ? <label className="text-caption text-ink-tertiary">附加花费（{CURRENCY_SYMBOLS[draft.currency]}）<input className={editInput} inputMode="decimal" aria-label="附加花费" placeholder="0.00" value={draft.expenses} onChange={e => patch({ expenses: e.target.value })} /></label>
      : item.additionalCostCents != null && <div className="flex items-center justify-between"><div><p className="text-caption text-ink-tertiary">总计</p><p className="num text-section text-[var(--color-warranty-elapsed)]">{money(item.additionalCostCents)}</p></div>
        <button className="press-text min-h-11 px-3 text-accent" onClick={() => { pendingSection.current = 'expenses'; onEdit() }}>编辑费用</button></div>,
    photos: !draft && photos.length > 0 && <div className="flex gap-2 overflow-x-auto">{photos.map((id,index) => assetMap.has(id) ? <button key={id} aria-label={'查看照片 '+(index+1)}
      className="press-text shrink-0 rounded-control" onClick={() => viewPhoto(id)}><img src={assetMap.get(id)} alt={'物品照片 '+(index+1)} className="h-24 w-24 rounded-control object-cover" /></button>
      : <span key={id} className="grid h-24 w-24 shrink-0 place-content-center rounded-control bg-surface-sunken text-caption text-ink-tertiary">此设备无原图</span>)}</div>,
    disposal: isDisposed(item) && <>
      {item.disposalMethod && <Spec label="方式">{DISPOSAL_METHOD_LABELS[item.disposalMethod]}</Spec>}
      {item.disposedAt && <Spec label="处置日期">{formatPurchaseDate(item.disposedAt)}</Spec>}
      {sold && draft && draft.currency !== (item.currency ?? 'CNY') && <p className="text-secondary text-danger">币种会同时应用到购买和出售金额，数字不会自动换算。</p>}
      {sold && <Spec label="出售金额">{money(item.salePriceCents!)}</Spec>}
      {sold && gross != null && <Spec label="原始总投入">{money(gross)}</Spec>}
      {sold && net != null && <Spec label="实际持有成本">{money(net)}</Spec>}
      {item.disposalNote && <Spec label="备注">{item.disposalNote}</Spec>}
    </>,
    tags: draft ? <DetailTagFields tags={tags} selected={draft.tagIds} newName={draft.newTagName} setNewName={newTagName => patch({ newTagName })} onChange={tagIds => patch({ tagIds })} onError={show} />
      : tagIds.length > 0 && <div className="flex flex-wrap gap-2">{tags.filter(tag => tagIds.includes(tag.id)).map(tag => <TagChip key={tag.id} name={tag.name} />)}</div>,
    note: draft ? <textarea className={editInput+' py-2'} aria-label="备注" placeholder="可选备注" rows={3} value={draft.note} onChange={e => patch({ note: e.target.value })} />
      : item.note && <p className="whitespace-pre-wrap break-words text-body">{item.note}</p>,
    timeline: <ol>{timelineOf(item).map(({label,time}) => <li key={label} className="relative ml-2 border-l border-line-strong py-2 pl-4">
      <span aria-hidden className="absolute -left-[4px] top-4 h-[7px] w-[7px] rounded-full bg-accent" />
      <span className="block text-body">{label}</span><time dateTime={time} className="text-caption text-ink-tertiary">{time.length === 10 ? formatPurchaseDate(time) : new Date(time).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}</time>
    </li>)}</ol>,
  }

  return <div ref={recordNode} data-item-detail data-editing={editing}>
    <PageHeader title={editing ? '编辑物品' : '物品详情'} onBack={editing ? onRead : onClose}
      backLabel={editing ? '取消' : undefined} backAriaLabel={editing ? '取消编辑' : undefined} floating collapsed={editing || collapsed}
      right={<>
        {editing ? <button key="save" type="button" aria-label="保存" className={headerAction} disabled={busy || mediaBusy}
          onClick={save}>保存</button>
          : <button key="edit" type="button" aria-label="编辑" className={headerAction} disabled={busy}
            onClick={onEdit}>编辑</button>}
        <button type="button" ref={menuButton} aria-label="更多操作" aria-haspopup="dialog" aria-expanded={sheet === 'menu'}
          className="press-icon grid h-11 w-11 place-content-center" onClick={() => setSheet('menu')}>
          <svg aria-hidden width="21" height="21" viewBox="0 0 24 24" fill="none"><path d="M6.5 12h.1m5.4 0h.1m5.4 0h.1" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round"/></svg>
        </button>
      </>} />
    <div className={(panel ? '' : 'animate-fade-rise ')+'px-4 pb-[calc(24px+env(safe-area-inset-bottom))] pt-3 sm:px-7'}>
      {!editing && <div ref={sentinelRef}><h1 ref={detailTitle} tabIndex={-1} className="text-page-title outline-none">物品详情</h1></div>}
      <div className="detail-layout">
        <div className="detail-identity" data-photo={hasPhotoCover}>
          {draft ? <ItemMediaEditor variant="detail" footer={heroMetrics} categories={categories} categoryId={draft.categoryId} iconAssetId={draft.iconAssetId}
            iconUrl={icon}
            assetUrls={new Map([...assetMap, ...draftUrls])} photoAssetIds={draft.photoAssetIds}
            onCover={iconAssetId => patch({ iconAssetId })} onPhotos={photoAssetIds => patch({ photoAssetIds })}
            onAsset={asset => setPendingAssets(current => [...current, asset])} onRecognize={() => setSheet('ai')} onBusyChange={setMediaBusy} onError={show}>
            <label><span className="sr-only">物品名称</span><input className="field-control item-form-name detail-name-edit" aria-label="物品名称" placeholder="物品名称" value={draft.name} onChange={e => patch({ name: e.target.value })} /></label>
          </ItemMediaEditor> : <section className="detail-summary rounded-sheet border border-line">
            <div className="detail-heading">
              {hasPhotoCover
                ? <button type="button" aria-label="查看封面大图" className="detail-photo relative rounded-control press:opacity-70" onClick={() => viewPhoto(item.iconAssetId)}>
                    <img src={icon} alt="" className="h-full w-full rounded-control object-contain" />
                    <span className="absolute bottom-1 right-1 grid h-7 w-7 place-content-center rounded-pill bg-surface-raised text-ink-secondary shadow-card">
                      <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7" />
                      </svg>
                    </span>
                  </button>
                : <ObjectPlate src={icon} alt="" bare className="aspect-square w-full" />}
              <div className="min-w-0">
                <h2 className="text-title-card [overflow-wrap:anywhere]">{item.name}</h2>
                <div className="mt-1.5 flex flex-wrap items-center gap-2"><StatusChip status={statusOf(item)} />
                  {quantity > 1 && <span className="num text-secondary text-ink-secondary">×{quantity}</span>}
                </div>
              </div>
            </div>
            <button type="button" className="detail-location flex min-h-12 w-full items-center gap-2 border-t border-hero-line py-2 text-left press:opacity-60"
              onClick={() => { pendingSection.current = 'purchase'; onEdit() }}>
              {!isDisposed(item) && <span className="sr-only">存放位置</span>}
              <ItemLocation className="flex-1" former={isDisposed(item)} value={item.containerPath || '添加位置'} />
              <span className="detail-select-chevron" aria-hidden />
            </button>
            {layout.hidden.includes('purchase') && categoryRow}
            {layout.quickQuantity && <div role="group" aria-label="快速调整数量" className="mb-3 flex items-center gap-3">
              <button className={bottomAction} aria-label="减少数量" disabled={busy || quantity <= 1} onClick={() => adjustQuantity(-1)}>−</button>
              <output className="num">{quantity}</output><button aria-label="增加数量" className={bottomAction} disabled={busy || quantity >= 9999} onClick={() => adjustQuantity(1)}>＋</button>
            </div>}
            {heroMetrics}
          </section>}
        </div>
        <div className="detail-record">
          {layout.order.filter(id => (editing || !layout.hidden.includes(id)) && sections[id]).map(id =>
            <section key={id} data-record-section={id} className="mt-4 rounded-surface border border-line bg-surface px-4 pb-4 pt-3 shadow-card">
              <h2 className="mb-3 flex items-center gap-2 text-section text-ink-primary">
                <span aria-hidden className="record-section-icon">{{ purchase:'▤', usage:'#', warranty:'♢', expenses:'▱', photos:'▧', disposal:'↗', tags:'#', note:'≡', timeline:'◷' }[id]}</span>{detailSections[id]}</h2>
              {sections[id]}
            </section>)}
          {!editing && <section aria-label="物品操作" className="mt-5 grid grid-cols-2 gap-2">
            {isOwned(item) && <button className={bottomAction+' record-sell'} onClick={() => beginLifecycle('disposal')}>变卖物品</button>}
            {isWishlist(item) && <button className={bottomAction+' text-success'} onClick={() => beginLifecycle('convert')}>转为持有</button>}
            {isDisposed(item) && <button className={bottomAction+' text-success'} disabled={busy} onClick={() => beginLifecycle('restore')}>恢复为持有</button>}
            {isOwned(item) ? <button className={bottomAction+' record-retire'} onClick={() => beginLifecycle('retire')}>退役物品</button>
              : <button className={bottomAction} onClick={() => setSheet('share')}>分享卡片</button>}
            <button className={bottomAction+' record-edit'} onClick={onEdit}>编辑物品</button>
            <button className={bottomAction+' record-delete'} onClick={() => setSheet('delete')}>删除物品</button>
          </section>}
        </div>
      </div>
    </div>
    <DetailMenu open={sheet === 'menu'} anchor={menuButton} onClose={complete}>
      {editing ? <DetailMenuItem icon="edit" onClick={() => action(onRead)}>退出编辑</DetailMenuItem>
        : <DetailMenuItem icon="edit" onClick={() => action(onEdit)}>编辑物品</DetailMenuItem>}
      {!editing && <><DetailMenuItem icon="share" onClick={() => setSheet('share')}>分享物品卡片</DetailMenuItem>
        {hasNativeItemTools() && <DetailMenuItem icon="code" onClick={() => setSheet('qr')}>生成码</DetailMenuItem>}</>}
      <DetailMenuItem icon="layout" className="detail-menu-group" onClick={() => setSheet('layout')}>自定义布局</DetailMenuItem>
      {!editing && <>
        <DetailMenuItem icon="quantity" className="detail-menu-group" aria-pressed={layout.quickQuantity} onClick={() => action(() => changeLayout({ ...layout, quickQuantity: !layout.quickQuantity }))}>{layout.quickQuantity ? '隐藏' : '显示'}数量快捷操作</DetailMenuItem>
        <DetailMenuItem icon="component" className="detail-menu-group" onClick={() => setSheet('components')}>添加组件</DetailMenuItem>
        <DetailMenuItem icon="delete" className="detail-menu-group text-danger" onClick={() => setSheet('delete')}>删除物品</DetailMenuItem>
      </>}
    </DetailMenu>
    <ModalSheet open={sheet === 'components'} label="添加组件" variant="picker" size="content" onClose={complete}>
      <div className="min-h-0 overflow-y-auto px-5 pb-[calc(18px+env(safe-area-inset-bottom))]">
        <h2 tabIndex={-1} data-modal-autofocus className="py-2 text-section outline-none">添加组件</h2>
        {(['purchase','usage','warranty','expenses','photos','tags','note'] as const).map(id => <button key={id} className={menuAction} onClick={() => {
          if (layout.hidden.includes(id)) changeLayout({ ...layout, hidden: layout.hidden.filter(hidden => hidden !== id) })
          pendingSection.current = id
          action(onEdit)
        }}>{detailSections[id]}<span aria-hidden>＋</span></button>)}
        <button className="press-text min-h-12 w-full text-accent" onClick={complete}>取消</button>
      </div>
    </ModalSheet>
    <DetailLayoutSheet open={sheet === 'layout'} onClose={complete} value={layout} onChange={changeLayout} />
    {(sheet === 'share' || sheet === 'qr') && <DetailShareSheet mode={sheet} onClose={complete} id={item.id} name={item.name} icon={icon} caption={[categoryName, '×'+quantity].filter(Boolean).join(' · ')} />}
    {sheet === 'photo' && <ModalSheet open label="物品照片" variant="picker" onClose={complete}>
      <button type="button" className="sheet-action ml-auto px-5 text-accent" onClick={complete}>完成</button>
      <img className="min-h-0 w-full flex-1 object-contain pb-4" src={assetMap.get(selectedPhoto)} alt="物品照片" />
    </ModalSheet>}
    <DisposalSheet open={isOwned(item) && (sheet === 'disposal' || sheet === 'retire')} initialMethod={sheet === 'retire' ? 'retired' : 'sold'} item={item} onSubmit={handleDisposal} onClose={complete} />
    {sheet === 'convert' && isWishlist(item) && <ConvertToOwnedSheet item={item} onSubmit={convert} onClose={complete} />}
    <ConfirmDialog open={sheet === 'restore' && isDisposed(item)} title="恢复为持有？" confirmLabel="确认恢复" danger
      message={`购买信息会保留。恢复后将清除处置日期和方式${sold ? '、出售金额 ' + money(item.salePriceCents!) : ''}${item.disposalNote ? '、处置备注' : ''}。`}
      onCancel={complete} onConfirm={() => {
        complete()
        void run(async () => { await itemRepository.restoreToOwned(item.id, lifecycleVersion.current); show('已恢复为持有') })
      }} />
    <ConfirmDialog open={sheet === 'delete'} title="删除此物品？" message="删除后，此物品将从列表和搜索结果中移除。" confirmLabel="删除" cancelLabel="取消" danger onConfirm={remove} onCancel={complete} />
    {draft && <AiRecognitionSheet open={sheet === 'ai'} onClose={complete} categories={categories} allowPurchaseInfo
      current={{ name: draft.name, note: draft.note, categoryName: categories.find(c => c.id === draft.categoryId)?.name ?? '', priceText: draft.price, purchaseDate: draft.date, purchasePlatform: draft.platform ?? '' }}
      onApply={values => patch({ name: values.name ?? draft.name, categoryId: matchRecognitionCategory(values.categoryName ?? null, categories)?.id ?? draft.categoryId,
        note: values.note ?? draft.note, price: values.priceText ?? draft.price, date: values.purchaseDate ?? draft.date, platform: values.purchasePlatform ?? draft.platform })} />}
    {editing && active && <DetailDraftGuard dirty={dirty} saving={busy} committed={committed} />}
    {toast}
  </div>
}
