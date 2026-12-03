import { useState, type ReactNode } from 'react'
import type { Category, Tag } from '../domain/types'
import { categoryPath } from '../domain/categoryTree'
import { isPurchasePlatform, platformLabel, PURCHASE_PLATFORMS, todayString } from '../domain/purchase'
import { tagRepository } from '../db/repositories/tagRepository'
import type { DetailDraft } from '../features/ui/detailDraft'
import QuantityPriceFields from './QuantityPriceFields'
import DateField from './DateField'
import TagChip from './TagChip'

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

export function DetailPurchaseFields({ draft, patch, categories }: {
  draft: DetailDraft; patch: (fields: Partial<DetailDraft>) => void; categories: Category[]
}) {
  const category = categoryPath(categories, draft.categoryId)
  return <div className="grid grid-cols-2 gap-3">
    <div className="col-span-2 divide-y divide-line-inner">
      <PurchaseSelect label="分类" value={draft.categoryId} description={category || '未分类'} onChange={categoryId => patch({ categoryId })}>
        {!category && <option value={draft.categoryId} disabled>未分类</option>}
        {categories.filter(c => c.id === draft.categoryId || !categories.some(child => child.parentId === c.id)).map(c =>
          <option key={c.id} value={c.id}>{categoryPath(categories, c.id)}</option>)}
      </PurchaseSelect>
      <PurchaseSelect label="购买来源" value={draft.platform ?? ''} description={draft.platform ? platformLabel(draft.platform) : '未填写'}
        onChange={value => patch({ platform: isPurchasePlatform(value) ? value : null })}>
        <option value="">未填写</option>
        {PURCHASE_PLATFORMS.map(platform => <option key={platform} value={platform}>{platformLabel(platform)}</option>)}
      </PurchaseSelect>
    </div>
    <div className="col-span-2"><QuantityPriceFields quantity={Number(draft.quantity)} setQuantity={quantity => patch({ quantity: String(quantity) })}
      currency={draft.currency} setCurrency={currency => patch({ currency })}
      priceText={draft.price} setPriceText={price => patch({ price })} priceIsTotal={draft.priceIsTotal} setPriceIsTotal={priceIsTotal => patch({ priceIsTotal })} includePrice /></div>
    <div className="col-span-2"><p className="mb-1 text-caption text-ink-tertiary">购买日期</p><DateField label="购买日期" value={draft.date} max={todayString()} onChange={date => patch({ date })} /></div>
    <div className="col-span-2"><p className="mb-1 text-caption text-ink-tertiary">物品到期日</p><DateField label="物品到期日" value={draft.expiresOn} onChange={expiresOn => patch({ expiresOn })} /></div>
    <div className="col-span-2 flex items-center gap-1" role="group" aria-label="心愿程度">
      <span className="mr-auto text-caption text-ink-tertiary">心愿程度</span>
      {[1,2,3,4,5].map(n => <button type="button" key={n} aria-label={'心愿程度 '+n+' 分'} aria-pressed={draft.wishRating >= n}
        className={'min-h-11 min-w-8 text-[22px] '+ (draft.wishRating >= n ? 'text-danger' : 'text-ink-faint')}
        onClick={() => patch({ wishRating: draft.wishRating === n ? 0 : n })}>{draft.wishRating >= n ? '♥' : '♡'}</button>)}
    </div>
  </div>
}

export function DetailTagFields({ tags, selected, onChange, onError }: {
  tags: Tag[]; selected: string[]; onChange: (ids: string[]) => void; onError: (text: string) => void
}) {
  const [newName, setNewName] = useState('')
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
    <div className="mt-2 flex items-center gap-2"><input aria-label="新建标签" placeholder="新建标签" value={newName} className={editInput} onChange={e => setNewName(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void add() } }} />
      <button className="min-h-11 shrink-0 px-2 text-accent disabled:opacity-40" disabled={busy || !newName.trim()} onClick={() => void add()}>添加</button></div>
  </>
}
