import { Fragment, useId, useRef, useState, type ReactNode } from 'react'
import { getIconPath } from '../data/icons'
import type { Category, Tag } from '../domain/types'
import { categoryPath } from '../domain/categoryTree'
import { isPurchasePlatform, platformLabel, PURCHASE_PLATFORMS } from '../domain/purchase'
import { tagRepository } from '../db/repositories/tagRepository'
import type { DetailDraft } from '../features/ui/detailDraft'
import CategoryPicker from './CategoryPicker'
import QuantityPriceFields from './QuantityPriceFields'
import StorageLocationField from './StorageLocationField'
import DateField from './DateField'
import TagChip from './TagChip'
import WishRating from './WishRating'

export const editInput = 'field-control min-h-11 w-full min-w-0 rounded-control bg-surface-sunken px-3 text-body text-ink-primary'

function PurchaseSelect({ label, value, description, onChange, children }: {
  label: string
  value: string
  description: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  return <label className="detail-select-row">
    <span className="text-secondary text-ink-secondary" aria-hidden="true">{label}</span>
    <span className="detail-select-value text-body text-ink-primary" aria-hidden="true">{description}</span>
    <span className="detail-select-chevron" aria-hidden="true" />
    <select aria-label={`选择${label}`} value={value} onChange={event => onChange(event.target.value)}>
      {children}
    </select>
  </label>
}

export function DetailPurchaseFields({ draft, patch, categories, maxPurchaseDate, disposed }: {
  disposed: boolean
  draft: DetailDraft; patch: (fields: Partial<DetailDraft>) => void; categories: Category[]; maxPurchaseDate: string
}) {
  const category = categories.find(c => c.id === draft.categoryId)
  const categoryLabel = useId()
  const path = categoryPath(categories, draft.categoryId) || '未分类'
  return <div className="grid grid-cols-2 gap-3">
    <div className="col-span-2 min-w-0"><StorageLocationField label={disposed ? '原位置' : '存放位置'} value={draft.containerPath} onChange={containerPath => patch({ containerPath })} /></div>
    <div className="col-span-2 divide-y divide-line-inner">
      <CategoryPicker categories={categories} value={draft.categoryId} onChange={categoryId => patch({ categoryId })}>
        {open => <button type="button" aria-label="选择分类" aria-haspopup="dialog" aria-describedby={categoryLabel}
          className="detail-select-row w-full text-left focus-visible:outline-offset-[-2px]" onClick={open}>
          <span className="flex items-center gap-1.5 text-secondary text-ink-secondary">
            <img src={getIconPath(category?.iconKey ?? 'other')} width="24" height="24" alt="" draggable={false} />
            分类
          </span>
          <span id={categoryLabel} className="detail-select-value text-body text-ink-primary">
            {path.split(' / ').map((name, index) => (
              <Fragment key={index}>
                {index > 0 && ' / '}
                <span className="inline-block max-w-full align-top text-balance">{name}</span>
              </Fragment>
            ))}
          </span>
          <span className="detail-select-chevron" aria-hidden="true" />
        </button>}
      </CategoryPicker>
      <PurchaseSelect label="购买来源" value={draft.platform ?? ''} description={draft.platform ? platformLabel(draft.platform) : '未填写'}
        onChange={value => patch({ platform: isPurchasePlatform(value) ? value : null })}>
        <option value="">未填写</option>
        {PURCHASE_PLATFORMS.map(platform => <option key={platform} value={platform}>{platformLabel(platform)}</option>)}
      </PurchaseSelect>
    </div>
    <div className="col-span-2"><QuantityPriceFields quantity={draft.quantity} setQuantity={quantity => patch({ quantity })}
      currency={draft.currency} setCurrency={currency => patch({ currency })}
      priceText={draft.price} setPriceText={price => patch({ price })} priceIsTotal={draft.priceIsTotal} setPriceIsTotal={priceIsTotal => patch({ priceIsTotal })} includePrice /></div>
    <div className="col-span-2"><p className="mb-1 text-caption text-ink-tertiary">购买日期</p><DateField label="购买日期" value={draft.date} max={maxPurchaseDate} onChange={date => patch({ date })} /></div>
    <div className="col-span-2"><p className="mb-1 text-caption text-ink-tertiary">物品到期日</p><DateField label="物品到期日" value={draft.expiresOn} onChange={expiresOn => patch({ expiresOn })} /></div>
    <div className="col-span-2">
      <WishRating label="心愿程度" value={draft.wishRating} onChange={wishRating => patch({ wishRating })} />
    </div>
  </div>
}

export function DetailUsageFields({ value, onChange }: { value: string | null; onChange: (value: string | null) => void }) {
  const previous = useRef('0')
  return <>
    <label className="form-toggle"><span>启用按次成本计算</span><input type="checkbox" role="switch" checked={value !== null}
      onChange={event => {
        if (value !== null) previous.current = value
        onChange(event.target.checked ? previous.current : null)
      }} /></label>
    {value !== null && <label className="mt-2 block text-caption text-ink-tertiary">使用次数
      <input className={editInput} inputMode="numeric" value={value}
        onChange={event => onChange(event.target.value)} />
    </label>}
  </>
}

export function DetailTagFields({ tags, selected, onChange, onError, newName, setNewName }: {
  newName: string; setNewName: (text: string) => void
  tags: Tag[]; selected: string[]; onChange: (ids: string[]) => void; onError: (text: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const add = async () => {
    if (!newName.trim() || busy) return
    setBusy(true)
    try {
      const tag = await tagRepository.getOrCreate(newName)
      onChange([...new Set([...selected, tag.id])].sort())
      setNewName('')
    } catch (e) { onError(e instanceof Error ? e.message : '标签创建失败') }
    finally { setBusy(false) }
  }
  return <>
    <div className="flex flex-wrap gap-2">{tags.map(tag => <TagChip key={tag.id} name={tag.name} selected={selected.includes(tag.id)}
      onClick={() => onChange((selected.includes(tag.id) ? selected.filter(id => id !== tag.id) : [...selected, tag.id]).sort())} />)}</div>
    <div className="mt-2 flex items-center gap-2"><input aria-label="新建标签" placeholder="新建标签" disabled={busy} value={newName} className={editInput} onChange={e => setNewName(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void add() } }} />
      <button className="min-h-11 shrink-0 px-2 text-accent disabled:opacity-40" disabled={busy || !newName.trim()} onClick={() => void add()}>添加</button></div>
    {newName.trim() && <p className="mt-2 text-caption text-ink-secondary" role="status">新标签还没添加，请点「添加」或清空输入。</p>}
  </>
}
