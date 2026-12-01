import { CURRENCY_SYMBOLS, type Currency } from '../domain/currency'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useBlocker, useLocation, useNavigate } from 'react-router'
import { useItemPanel } from '../components/ItemPanel'
import { childrenOf } from '../domain/categoryTree'
import { presetIconOfAssetId } from '../data/icons'
import type { Asset, ItemStatus, PurchasePlatform } from '../domain/types'
import { ITEM_STATUS_LABELS } from '../domain/lifecycle'
import {
  PURCHASE_PLATFORMS,
  calculateDailyCostCents,
  calculateOwnershipDays,
  calculateTotalCostCents,
  formatCents,
  parsePriceInput,
  platformLabel,
  todayString,
  validatePriceInput,
} from '../domain/purchase'
import {
  useCategories,
  useContainerPaths,
  usePresetAssetMap,
  useTags,
} from '../features/data/hooks'
import { itemRepository } from '../db/repositories/itemRepository'
import { tagRepository } from '../db/repositories/tagRepository'
import PageHeader from '../components/PageHeader'
import ModalSheet from '../components/ModalSheet'
import { CategoryIconTile } from '../components/CategoryCard'
import TagChip from '../components/TagChip'
import ConfirmDialog from '../components/Dialogs'
import { useToast } from '../components/Toast'
import ItemMediaEditor, { useDraftMedia } from '../components/ItemMediaEditor'
import QuantityPriceFields from '../components/QuantityPriceFields'
import { requestListReveal } from '../features/ui/listReveal'
import { itemPanelBackground } from '../features/ui/itemPanelRouting'
import AiRecognitionSheet from '../components/AiRecognitionSheet'
import { matchRecognitionCategory, validateRecognitionCandidate } from '../domain/recognition'
import DateField from '../components/DateField'
import WarrantyInput from '../components/WarrantyInput'
import { DEFAULT_WARRANTY_MONTHS, validateWarranty, warrantyDate, type WarrantySelection } from '../domain/warranty'
import { useUpdateGuard } from '../features/pwa/PwaUpdateContext'

/**
 * 分组容器：与详情页 GroupCard 同一套语言（surface 卡 + label + inner cells）。
 * 编辑页 = 详情页进入编辑状态，而不是另一套后台表单。
 */
function GroupCard({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between px-1">
        <p className="text-label text-ink-tertiary">{title}</p>
        {hint && <p className="text-caption text-ink-tertiary">{hint}</p>}
      </div>
      <div className="overflow-hidden rounded-surface border border-line bg-surface px-4 py-1 shadow-card">
        {children}
      </div>
    </section>
  )
}

/** Inner cell 行：同一分组内的字段行以 hairline 分隔，不再每字段一张卡 */
function FormRow({ children }: { children: ReactNode }) {
  return <div className="py-3.5 [&+&]:border-t [&+&]:border-line-inner">{children}</div>
}

/** 行内字段标签 + 说明 */
function RowLabel({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="mb-2 flex items-baseline justify-between">
      <p className="text-label text-ink-tertiary">{label}</p>
      {hint && <p className="text-caption text-ink-tertiary">{hint}</p>}
    </div>
  )
}

/** 无边框输入：cell 自身就是容器，输入不再套第二层框（视觉减负，焦点走全局 focus-visible 环） */
const bareInputClass =
  'w-full bg-transparent text-[16px] text-ink-primary outline-none transition-colors placeholder:text-ink-faint'

/** 胶囊选择项（分类 / 平台）：选中用实心墨色；未选中按层级取「浅底」或「白底 + 描边」 */
function ChipButton({
  label,
  selected,
  onClick,
  quiet = false,
}: {
  label: string
  selected: boolean
  onClick: () => void
  quiet?: boolean
}) {
  const restClass = quiet
    ? 'border border-line-strong bg-surface text-ink-secondary'
    : 'bg-surface-sunken text-ink-secondary'
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`choice-chip flex min-h-[36px] items-center whitespace-nowrap rounded-pill px-3.5 text-secondary ${
        selected ? 'bg-accent text-ink-inverse' : restClass
      }`}
    >
      {label}
    </button>
  )
}

function FieldTile({label, value, symbol, onClick}: {label: string; value: string; symbol: string; onClick?: () => void}) {
  return <button type="button" aria-label={'选择' + label} disabled={!onClick} onClick={onClick} className="form-field-button">
    <span className="mb-2 flex justify-between"><span className="grid h-7 w-7 place-items-center rounded-full bg-accent-soft font-bold text-accent" aria-hidden>{symbol}</span>{onClick && <span className="text-ink-faint" aria-hidden>›</span>}</span>
    <span className="block text-caption text-ink-tertiary">{label}</span><span className="block truncate text-item text-ink-primary">{value}</span>
  </button>
}

/** 新增物品的草稿归本页所有，提交成功后回到列表。 */
export default function ItemFormPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { toast, show } = useToast()

  const categories = useCategories()
  const tags = useTags()
  const containers = useContainerPaths() ?? []
  const assetMap = usePresetAssetMap()

  const [recognized] = useState(() => {
    if (!location.state?.recognizedItem) return null
    try { return validateRecognitionCandidate(location.state.recognizedItem, 'order') }
    catch { return null }
  })
  const [iconAssetId, setIconAssetId] = useState('preset-other')
  const [photoAssetIds, setPhotoAssetIds] = useState<string[]>([])
  const [pendingAssets, setPendingAssets] = useState<Asset[]>([])
  useEffect(() => {
    setPendingAssets(previous => {
      const kept = previous.filter(asset => asset.id === iconAssetId || photoAssetIds.includes(asset.id))
      return kept.length === previous.length ? previous : kept
    })
  }, [iconAssetId, photoAssetIds])
  const draftUrls = useDraftMedia(pendingAssets)
  const [mediaBusy, setMediaBusy] = useState(false)
  const [recognitionOpen, setRecognitionOpen] = useState(location.state?.openRecognition === true)
  const [statusOpen, setStatusOpen] = useState(false)
  const [containerOpen, setContainerOpen] = useState(false)
  const [containerPath, setContainerPath] = useState<string>(typeof location.state?.containerPath === 'string' ? location.state.containerPath.slice(0, 256) : '')
  const [containerDraft, setContainerDraft] = useState('')
  const [expiresOn, setExpiresOn] = useState('')
  const [usageCount, setUsageCount] = useState<number | null>(null)
  const [currency, setCurrency] = useState<Currency>('CNY')
  const [priceIsTotal, setPriceIsTotal] = useState(false)
  const [quantity, setQuantity] = useState(1)
  const [wishRating, setWishRating] = useState(0)
  const [tagEntryOpen, setTagEntryOpen] = useState(false)
  const [categoryOpen, setCategoryOpen] = useState(false)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [name, setName] = useState(recognized?.name ?? '')
  const [rootId, setRootId] = useState<string | null>(null)
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [tagIds, setTagIds] = useState<string[]>([])
  const [note, setNote] = useState(recognized?.note ?? '')
  const [newTagName, setNewTagName] = useState('')
  // 购买信息（全部可选）
  const [purchaseDate, setPurchaseDate] = useState(recognized?.purchaseDate ?? '')
  const [priceText, setPriceText] = useState(recognized?.priceText ?? '')
  const [additionalCostText, setAdditionalCostText] = useState('')
  const [purchasePlatform, setPurchasePlatform] = useState<PurchasePlatform | null>(recognized?.purchasePlatform ?? null)
  const [status, setStatus] = useState<ItemStatus>('owned')
  const [warranty, setWarranty] = useState<WarrantySelection>({ kind: 'months', months: DEFAULT_WARRANTY_MONTHS })
  const [warrantyExpanded, setWarrantyExpanded] = useState(false)
  const warrantyPanelId = useId()
  const nameFieldId = useId()
  const warrantyExpiresAt = warrantyDate(purchaseDate, warranty)
  const [saving, setSaving] = useState(false)
  const committed = useRef(false)
  const saveInFlight = useRef(false)

  const handleBack = () => {
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate('/items', { replace: true })
  }
  const [initialized, setInitialized] = useState(false)
  const loading = !categories || !tags || !assetMap || !initialized
  const { entering, active } = useItemPanel(handleBack, !loading)

  /**
   * 编辑态不允许自动刷新到新版本：用户正在输入，reload 会丢掉未保存内容。
   * 发现新版本时改为"新版本已就绪"，保存/离开后自动应用。
   */
  useUpdateGuard(active, 'item-form')

  useEffect(() => {
    if (initialized || !categories) return
    const root = categories.find(category => !category.parentId && category.name === '生活与护理') ?? childrenOf(categories, null)[0]
    const match = matchRecognitionCategory(recognized?.categoryName ?? null, categories)
    if (match) {
      setRootId(match.parentId ?? match.id)
      setCategoryId(match.id)
    } else if (root) {
      setRootId(root.id)
      setCategoryId(childrenOf(categories, root.id)[0]?.id ?? root.id)
    }
    setInitialized(true)
  }, [categories, initialized, recognized])

  /** dirty 判定用的表单快照：任何参与保存的字段都必须在此 */
  const formSnapshot = () =>
    JSON.stringify({
      name: name.trim(),
      photoAssetIds, quantity, wishRating, currency, containerPath, expiresOn, usageCount, priceIsTotal,
      iconAssetId,
      categoryId,
      tagIds: [...tagIds].sort(),
      note: note.trim(),
      status,
      purchaseDate,
      priceText,
      additionalCostText,
      purchasePlatform,
      warrantyExpiresAt,
      warranty,
    })

  const initialSnapshot = useRef<string>('')
  useEffect(() => {
    if (loading) return
    if (!initialSnapshot.current) initialSnapshot.current = formSnapshot()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading])

  const dirty = useMemo(() => {
    if (!initialSnapshot.current) return false
    return formSnapshot() !== initialSnapshot.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    name,
    iconAssetId,
    photoAssetIds, quantity, wishRating, currency, containerPath, expiresOn, usageCount, priceIsTotal,
    categoryId,
    tagIds,
    note,
    status,
    purchaseDate,
    priceText,
    additionalCostText,
    purchasePlatform,
    warrantyExpiresAt,
    warranty,
  ])

  const protectDraft = (dirty || Boolean(recognized)) && !saving
  const blocker = useBlocker(() => protectDraft && active && !committed.current)
  // 整页刷新/离开不经过 SPA 路由，交给浏览器原生离开确认。
  useEffect(() => {
    if (!protectDraft || !active) return
    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', confirmLeave)
    return () => window.removeEventListener('beforeunload', confirmLeave)
  }, [protectDraft, active])


  if (loading || entering) {
    const pending = <div><PageHeader title="新增物品" onBack={handleBack} />
      <p className="px-5 py-10 text-secondary text-ink-tertiary" role="status">正在载入表单…</p></div>
    return pending
  }

  const roots = childrenOf(categories, null)
  const childCategories = rootId ? childrenOf(categories, rootId) : []
  const canSave = name.trim().length > 0 && categoryId !== null && !saving && !mediaBusy
  const currentIcon = presetIconOfAssetId(iconAssetId)
  // 优先用资产表解析（兼容未来的 AI / 拍照资产），缺失时回落到包内 preset 路径
  const iconUrl =
    draftUrls.get(iconAssetId) ?? assetMap?.get(iconAssetId) ?? currentIcon?.path ?? '/icons/items/other.webp'

  // 实时预览：总投入只要填了价格或附加花费任一即可显示
  // 日均使用成本额外需要购买日期（缺日期时只显示总投入，不显示日均）
  const previewTotalCents = calculateTotalCostCents(
    parsePriceInput(priceText),
    parsePriceInput(additionalCostText), quantity, priceIsTotal,
  )
  const subtotal = calculateTotalCostCents(parsePriceInput(priceText), null, quantity, priceIsTotal)
  const chosenStatusLabel = ITEM_STATUS_LABELS[status]
  const categoryLabel = categories.find(category => category.id === categoryId)?.name ?? (rootId ? '请选择子分类' : '请选择')
  const assetUrls = new Map([...assetMap, ...draftUrls])
  const previewDailyCents = calculateDailyCostCents(previewTotalCents, purchaseDate || null)
  const previewDays = purchaseDate ? calculateOwnershipDays(purchaseDate) : null
  const today = todayString()

  /** 输入过程中允许暂时省略小数点两侧的数字，提交时再校验完整格式。 */
  const handleAmountChange = (raw: string, set: (v: string) => void) => {
    if (raw === '' || /^\d*(\.\d{0,2})?$/.test(raw)) set(raw)
  }

  const toggleTag = (tid: string) => {
    setTagIds((prev) => (prev.includes(tid) ? prev.filter((t) => t !== tid) : [...prev, tid]))
  }

  const handleAddTag = async () => {
    const raw = newTagName.trim()
    if (!raw) return
    try {
      const tag = await tagRepository.getOrCreate(raw)
      setTagIds((prev) => (prev.includes(tag.id) ? prev : [...prev, tag.id]))
      setNewTagName('')
    } catch (e) {
      show(e instanceof Error ? e.message : '标签创建失败')
    }
  }

  const handleSave = async () => {
    if (!canSave || saveInFlight.current) return
    const error = status === 'wishlist' ? null : validatePriceInput(priceText, '购买价格')
      ?? validatePriceInput(additionalCostText, '附加花费')
      ?? validateWarranty(purchaseDate, warranty)
    if (error) { show(error); return }
    saveInFlight.current = true
    setSaving(true)
    // 心愿物品不携带购买/保修信息（可以之后再转为持有时补齐）
    const isWish = status === 'wishlist'
    const purchase = {
      status,
      purchaseDate: isWish ? null : purchaseDate || null,
      purchasePriceCents: isWish ? null : parsePriceInput(priceText),
      additionalCostCents: isWish ? null : parsePriceInput(additionalCostText),
      purchasePlatform: isWish ? null : purchasePlatform,
      warrantyExpiresAt: isWish ? null : warrantyExpiresAt || null,
      disposedAt: null,
      disposalMethod: null,
      salePriceCents: null,
      disposalNote: null,
    }
    const input = {
      name, categoryId: categoryId!, iconAssetId, note, tagIds, quantity, wishRating, photoAssetIds,
      currency, containerPath: containerPath.trim(), expiresOn, usageCount, purchasePriceIsTotal: priceIsTotal,
      pendingAssets: pendingAssets.filter(asset => iconAssetId === asset.id || photoAssetIds.includes(asset.id)),
      ...purchase,
    }
    try {
      const saved = await itemRepository.create(input)
      requestListReveal(saved.id)
      committed.current = true
      const background = itemPanelBackground(location)
      if (background?.pathname === '/items' && window.history.state?.idx > 0) navigate(-1)
      else navigate('/items', { replace: true })
    } catch (e) {
      saveInFlight.current = false
      show(e instanceof Error ? e.message : '保存失败')
      setSaving(false)
    }
  }

  const content = (
    <div>
      <PageHeader
        title="新增物品"
        onBack={handleBack}
        backLabel="取消"
        right={
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave}
            className={`chrome flex h-11 min-w-16 items-center justify-center rounded-pill border border-line px-4 text-secondary transition-colors duration-200 ${
              canSave
                ? 'font-medium text-accent active:opacity-70'
                : 'text-ink-faint'
            }`}
          >
            保存
          </button>
        }
      />

      <div className="flex flex-col gap-4 px-4 pt-8 sm:px-7">
        <ItemMediaEditor iconAssetId={iconAssetId} iconUrl={iconUrl} onCover={setIconAssetId}
          categories={categories} categoryId={categoryId} photoAssetIds={photoAssetIds} onPhotos={setPhotoAssetIds}
          assetUrls={assetUrls} onAsset={asset => setPendingAssets(previous => [...previous, asset])}
          onRecognize={() => setRecognitionOpen(true)} onBusyChange={setMediaBusy} onError={show}>
          <label htmlFor={nameFieldId} className="item-form-name-label">物品名称</label>
          <input id={nameFieldId} value={name} onChange={event => setName(event.target.value)} aria-label="物品名称"
            placeholder="物品名称" autoComplete="off" className="item-form-name" />
        </ItemMediaEditor>
        <textarea aria-label="物品描述" value={note} onChange={event => setNote(event.target.value)}
          placeholder="物品描述" rows={note.includes('\n') ? 3 : 1}
          className="min-h-11 w-full resize-y rounded-control bg-surface px-4 py-3 text-base text-ink-primary placeholder:text-ink-tertiary"/>
        <div className="grid grid-cols-2 gap-3">
          <FieldTile label="分类" value={categoryLabel} symbol="⌂" onClick={() => setCategoryOpen(true)}/>
          <FieldTile label="状态" value={chosenStatusLabel} symbol="✓" onClick={() => setStatusOpen(true)}/>
          {status !== 'wishlist' && <FieldTile label="购买来源" value={purchasePlatform ? platformLabel(purchasePlatform) : '请选择'} symbol="▣" onClick={() => setSourceOpen(true)}/>}
          <FieldTile label="存放容器" value={containerPath || '请选择'} symbol="▦" onClick={() => {setContainerDraft(containerPath); setContainerOpen(true)}}/>
        </div>
        <section className="rounded-card bg-surface px-4 pb-2">
          <FormRow>
            <button type="button" aria-expanded={tagEntryOpen} onClick={() => setTagEntryOpen(!tagEntryOpen)}
              className="flex min-h-10 w-full items-center justify-between text-label text-ink-tertiary">标签 <span className="text-lg text-accent" aria-hidden>{tagEntryOpen ? '−' : '⊕'}</span></button>
            <div className="flex flex-wrap gap-2">
              {tags.filter(tag => tagEntryOpen || tagIds.includes(tag.id)).map(tag =>
                <TagChip key={tag.id} name={tag.name} selected={tagIds.includes(tag.id)} onClick={() => toggleTag(tag.id)}/>)}
            </div>
            {!tagEntryOpen && !tagIds.length && <button type="button" onClick={() => setTagEntryOpen(true)} className="min-h-10 text-secondary text-ink-tertiary">请选择标签</button>}
            {tagEntryOpen && <div className="mt-3 flex gap-2">
              <input
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleAddTag()
                  }
                }}
                placeholder="新建标签，如：白色"
                className={`${bareInputClass} h-11 min-w-0 flex-1 rounded-control bg-surface-sunken px-4 text-body`}
              />
              <button
                type="button"
                onClick={() => void handleAddTag()}
                disabled={!newTagName.trim()}
                className={`h-11 shrink-0 rounded-control px-4 text-secondary transition-colors ${
                  newTagName.trim()
                    ? 'bg-ink-solid font-medium text-ink-inverse active:opacity-70'
                    : 'bg-surface-sunken text-ink-faint'
                }`}
              >
                添加
              </button>
            </div>}
          </FormRow>
        </section>

        <QuantityPriceFields currency={currency} setCurrency={setCurrency} quantity={quantity} setQuantity={setQuantity} priceText={priceText}
          setPriceText={value => handleAmountChange(value, setPriceText)} priceIsTotal={priceIsTotal}
          setPriceIsTotal={setPriceIsTotal} includePrice={status !== 'wishlist'} />
        {status !== 'wishlist' && <>
          {subtotal !== null && <GroupCard title="价格明细"><FormRow>
            <dl className="space-y-2 text-secondary text-ink-secondary">
              <div className="flex justify-between"><dt>{priceIsTotal ? '总价' : '单价'}</dt><dd>{formatCents(parsePriceInput(priceText)!, currency)}</dd></div>
              <div className="flex justify-between"><dt>数量</dt><dd>× {quantity}</dd></div>
              <div className="flex justify-between border-t border-line pt-2 font-semibold text-ink-primary"><dt>小计</dt><dd className="text-accent">{formatCents(subtotal, currency)}</dd></div>
            </dl>
          </FormRow></GroupCard>}
          <GroupCard title="购买信息">
            <FormRow>
              <RowLabel label="购买日期" />
              <DateField label="购买日期" value={purchaseDate} max={today} onChange={setPurchaseDate} />
            </FormRow>

            <FormRow>
            <button type="button" aria-expanded={warrantyExpanded} aria-controls={warrantyPanelId}
                data-warranty-toggle onClick={event => {
                  if (warrantyExpanded) event.currentTarget.focus({ preventScroll: true })
                  setWarrantyExpanded(value => !value)
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-control text-left text-ink-primary">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-info-soft text-info" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m12 3 8 3v5c0 5-8 10-8 10S4 16 4 11V6z" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></svg>
                </span>
                <span className="min-w-0 flex-1"><span className="block text-body">保修信息</span><span className="mt-0.5 block truncate text-caption text-ink-tertiary">
                  {warrantyExpiresAt ? `到期日 ${warrantyExpiresAt}` : warranty.kind === 'none' ? '不记录保修' : '选择购买日期后计算到期日'}
                </span></span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"
                  className={`shrink-0 text-ink-tertiary transition-transform duration-200 ${warrantyExpanded ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
              </button>
              <div id={warrantyPanelId} className="warranty-disclosure" data-open={warrantyExpanded} aria-hidden={!warrantyExpanded} inert={!warrantyExpanded}>
                <div className="min-h-0 overflow-hidden"><div className="pt-4">
                  <WarrantyInput purchaseDate={purchaseDate} value={warranty} onChange={setWarranty} />
                </div></div>
              </div>
            </FormRow>

            <FormRow>
              <RowLabel label="附加花费" hint="配件 / 维修 / 升级" />
              <div className="flex h-11 items-center gap-2 rounded-control bg-surface-sunken px-3">
                <span className="text-body text-ink-tertiary">{CURRENCY_SYMBOLS[currency]}</span>
                <input aria-label="附加花费" value={additionalCostText} onChange={event => handleAmountChange(event.target.value, setAdditionalCostText)}
                  placeholder="0.00" inputMode="decimal" className={`num min-w-0 flex-1 ${bareInputClass}`} />
              </div>
            </FormRow>
            <FormRow>
              <label className="form-toggle !mt-0 !border-0 !pt-0"><span>启用按次成本计算</span>
                <input role="switch" type="checkbox" checked={usageCount !== null} onChange={event => setUsageCount(event.target.checked ? 0 : null)}/></label>
              {usageCount !== null && <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <label className="text-secondary text-ink-secondary">使用次数 <input type="number" min="0" max="999999"
                  inputMode="numeric" value={usageCount} onFocus={event => event.target.select()} onChange={event => {
                    const n = Number(event.target.value)
                    if (Number.isInteger(n) && n >= 0 && n <= 999999) setUsageCount(n)
                  }} className="ml-1 w-20 rounded-control bg-surface-sunken p-2 text-base text-ink-primary" /></label>
                {previewTotalCents !== null && usageCount > 0 && <span className="text-secondary text-accent">{formatCents(previewTotalCents / usageCount, currency)} / 次</span>}
              </div>}
            </FormRow>

            {/* 实时预览：总投入 / 已持有天数 / 日均使用成本 */}
            {previewTotalCents !== null && (
              <FormRow>
                <div className="overflow-hidden rounded-control border border-money-line bg-money-soft">
                  <div className="flex items-baseline justify-between px-3.5 py-3">
                    <p className="text-label text-ink-tertiary">总投入</p>
                    <p className="num text-item text-ink-primary">
                      {formatCents(previewTotalCents, currency)}
                    </p>
                  </div>
                  {previewDailyCents !== null && previewDays !== null && (
                    <div className="border-t border-money-line px-3.5 py-3">
                      <div className="flex items-baseline justify-between">
                        <p className="text-label text-money-deep">日均使用成本</p>
                        <p className="flex items-baseline gap-1">
                          <span className="num text-metric text-ink-primary">
                            {formatCents(previewDailyCents, currency)}
                          </span>
                          <span className="text-caption text-ink-secondary">/ 天</span>
                        </p>
                      </div>
                      <p className="num mt-1.5 text-caption text-ink-tertiary">
                        已持有 {previewDays} 天
                      </p>
                    </div>
                  )}
                </div>
              </FormRow>
            )}
          </GroupCard>
        </>}
        <GroupCard title="到期时间"><FormRow>
          <DateField label="到期时间" value={expiresOn} onChange={setExpiresOn}/>
        </FormRow></GroupCard>
        <div className="rounded-card bg-surface p-4">
          <div className="flex justify-between text-label text-danger"><span>♥ 心愿度</span><output aria-live="polite">{wishRating}/5</output></div>
          <div role="group" aria-label="心愿度" className="mt-2 grid grid-cols-5">
            {[1,2,3,4,5].map(score => <button key={score} type="button" aria-label={`心愿度 ${score} 分`} aria-pressed={wishRating === score}
              onClick={() => setWishRating(wishRating === score ? 0 : score)} className="flex min-h-12 items-center justify-center text-danger">
              <svg width="28" height="28" viewBox="0 0 24 24" fill={score <= wishRating ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 21S2.5 15.3 2.5 8.5a5 5 0 0 1 9.5-2 5 5 0 0 1 9.5 2C21.5 15.3 12 21 12 21Z"/></svg>
            </button>)}
          </div>
        </div>

        {/* ---------- 底部动作区：主操作拇指可达，取消是次操作；危险操作不进表单 ---------- */}
        <div className="animate-fade-rise flex flex-col gap-2.5 pb-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave}
            className={`flex h-12 items-center justify-center gap-2 rounded-control text-body font-medium transition-all duration-150 ${
              canSave
                ? 'bg-accent text-ink-inverse shadow-card active:scale-[0.98] active:opacity-80'
                : 'bg-surface-sunken text-ink-faint'
            }`}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="12" cy="12" r="9" />
              <path d="m8.5 12.5 2.5 2.5 4.5-5" />
            </svg>
            添加物品
          </button>
          <button
            type="button"
            onClick={handleBack}
            className="flex h-12 items-center justify-center rounded-control border border-line bg-surface text-body text-ink-secondary transition-colors active:bg-surface-sunken"
          >
            取消
          </button>
        </div>
      </div>

      <ModalSheet open={statusOpen} label="物品状态" variant="picker" size="compact" onClose={() => setStatusOpen(false)}>
        <div className="p-5"><h2 className="mb-3 text-section">物品状态</h2>
          <div className="flex gap-2">{(['owned','wishlist'] as const).map(value => <ChipButton key={value} label={ITEM_STATUS_LABELS[value]} selected={status === value}
            onClick={() => {setStatus(value); setStatusOpen(false)}} />)}</div>
        </div>
      </ModalSheet>
      <ModalSheet open={containerOpen} label="存放容器" variant="picker" size="compact" onClose={() => setContainerOpen(false)}>
        <div className="min-h-0 overflow-auto p-5"><h2 className="mb-3 text-section">存放容器</h2>
          <label className="text-caption text-ink-secondary">容器路径
            <input value={containerDraft} maxLength={256} placeholder="例如 家 / 客厅 / 抽屉" onChange={e => setContainerDraft(e.target.value)}
              className="my-2 block h-11 w-full rounded-control bg-surface-sunken px-3 text-base text-ink-primary" /></label>
          <div className="my-2 flex flex-wrap gap-2"><ChipButton label="无容器" selected={!containerDraft} onClick={() => setContainerDraft('')} />
            {containers.map(path => <ChipButton key={path} label={path} selected={containerDraft === path} onClick={() => setContainerDraft(path)}/>)}</div>
          <button type="button" className="mt-3 h-11 w-full rounded-control bg-accent text-ink-inverse" onClick={() => {setContainerPath(containerDraft.trim()); setContainerOpen(false)}}>完成</button>
        </div>
      </ModalSheet>

      <ModalSheet open={categoryOpen} onClose={() => setCategoryOpen(false)} label="分类" variant="picker">
        <header className="flex min-h-14 items-center justify-between border-b border-line px-4">
          <h2 tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">分类</h2>
          <button type="button" onClick={() => setCategoryOpen(false)} className="min-h-11 rounded-pill px-4 text-secondary text-accent">完成</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-[calc(24px+env(safe-area-inset-bottom))]">
          <div className="grid grid-cols-3 gap-2">
            {roots.map(category => <button key={category.id} type="button" aria-pressed={rootId === category.id} className={`choice-chip flex min-h-20 flex-col items-center justify-center gap-2 rounded-control border p-2 text-caption ${rootId === category.id ? 'border-accent-line bg-accent-soft text-accent' : 'border-line bg-surface text-ink-secondary'}`}
              onClick={() => { setRootId(category.id); setCategoryId(childrenOf(categories, category.id).length > 0 ? null : category.id) }}>
              <CategoryIconTile category={category} size={28} />{category.name}
            </button>)}
          </div>
          {childCategories.length > 0 && <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="子分类">
            {childCategories.map(category => <ChipButton key={category.id} label={category.name} selected={categoryId === category.id} quiet onClick={() => setCategoryId(category.id)} />)}
          </div>}
          {rootId && !categoryId && childCategories.length > 0 && <p className="mt-3 text-caption text-ink-tertiary">请选择子分类</p>}
        </div>
      </ModalSheet>

      <ModalSheet open={sourceOpen} onClose={() => setSourceOpen(false)} label="购买来源" variant="picker" size="compact">
        <header className="flex min-h-14 items-center justify-between border-b border-line px-4">
          <h2 tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">购买来源</h2>
          <button type="button" onClick={() => setSourceOpen(false)} className="min-h-11 rounded-pill px-4 text-secondary text-accent">完成</button>
        </header>
        <div className="min-h-0 overflow-y-auto p-4 pb-[calc(24px+env(safe-area-inset-bottom))]">
          <div className="grid grid-cols-3 gap-2">
            {([null, ...PURCHASE_PLATFORMS] as const).map(platform => <button key={platform ?? 'none'} type="button" aria-pressed={purchasePlatform === platform}
              onClick={() => setPurchasePlatform(platform)} className={`choice-chip min-h-16 rounded-control border p-2 text-caption ${purchasePlatform === platform ? 'border-accent-line bg-accent-soft text-accent' : 'border-line bg-surface text-ink-secondary'}`}>{platform ? platformLabel(platform) : '未填写'}</button>)}
          </div>
        </div>
      </ModalSheet>

      <AiRecognitionSheet open={recognitionOpen} onClose={() => setRecognitionOpen(false)} categories={categories} allowPurchaseInfo={status !== 'wishlist'}
        current={{ name, categoryName: categories.find(category => category.id === categoryId)?.name ?? '', note, priceText, purchaseDate, purchasePlatform: purchasePlatform ?? '' }}
        onApply={values => {
          if (values.name != null) setName(values.name)
          if (values.note != null) setNote(values.note)
          const category = matchRecognitionCategory(values.categoryName ?? null, categories)
          if (category) { setCategoryId(category.id); setRootId(category.parentId ?? category.id) }
          if (status !== 'wishlist') {
            if (values.priceText != null) setPriceText(values.priceText)
            if (values.purchaseDate != null) setPurchaseDate(values.purchaseDate)
            if (values.purchasePlatform != null) setPurchasePlatform(values.purchasePlatform)
          }
        }} />

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title="放弃此次修改？"
        confirmLabel="放弃修改"
        cancelLabel="继续编辑"
        danger
        onConfirm={() => {
          if (blocker.state === 'blocked') blocker.proceed()
        }}
        onCancel={() => { if (blocker.state === 'blocked') blocker.reset() }}
      />
      {toast}
    </div>
  )
  return content
}
