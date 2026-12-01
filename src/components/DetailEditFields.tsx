import { useId, useState } from 'react'
import type { Category, Tag } from '../domain/types'
import { categoryPath } from '../domain/categoryTree'
import { isPurchasePlatform, platformLabel, PURCHASE_PLATFORMS, todayString } from '../domain/purchase'
import { tagRepository } from '../db/repositories/tagRepository'
import { useContainerPaths } from '../features/data/hooks'
import type { DetailDraft } from '../features/ui/detailDraft'
import QuantityPriceFields from './QuantityPriceFields'
import DateField from './DateField'
import TagChip from './TagChip'

export const editInput = 'min-h-11 w-full rounded-control border border-line bg-surface-sunken px-3 text-[16px] text-ink-primary'

export function DetailPurchaseFields({ draft, patch, categories }: {
  draft: DetailDraft; patch: (fields: Partial<DetailDraft>) => void; categories: Category[]
}) {
  const containers = useContainerPaths() ?? []
  const optionsId = useId()
  return <div className="grid grid-cols-2 gap-3">
    <label className="text-caption text-ink-tertiary">分类
      <select aria-label="选择分类" className={editInput} value={draft.categoryId} onChange={e => patch({ categoryId: e.target.value })}>
        {categories.filter(c => c.id === draft.categoryId || !categories.some(child => child.parentId === c.id)).map(c =>
          <option key={c.id} value={c.id}>{categoryPath(categories, c.id)}</option>)}
      </select>
    </label>
    <label className="text-caption text-ink-tertiary">购买来源
      <select aria-label="选择购买来源" className={editInput} value={draft.platform ?? ''} onChange={e => patch({ platform: isPurchasePlatform(e.target.value) ? e.target.value : null })}>
        <option value="">未填写</option>{PURCHASE_PLATFORMS.map(p => <option key={p} value={p}>{platformLabel(p)}</option>)}
      </select>
    </label>
    <div className="col-span-2"><QuantityPriceFields quantity={Number(draft.quantity)} setQuantity={quantity => patch({ quantity: String(quantity) })}
      currency={draft.currency} setCurrency={currency => patch({ currency })}
      priceText={draft.price} setPriceText={price => patch({ price })} priceIsTotal={draft.priceIsTotal} setPriceIsTotal={priceIsTotal => patch({ priceIsTotal })} includePrice /></div>
    <div className="col-span-2"><p className="mb-1 text-caption text-ink-tertiary">购买日期</p><DateField label="购买日期" value={draft.date} max={todayString()} onChange={date => patch({ date })} /></div>
    <label className="text-caption text-ink-tertiary">收纳位置<input className={editInput} list={optionsId} maxLength={256} placeholder="书房/书架" value={draft.containerPath} onChange={e => patch({ containerPath: e.target.value })} />
      <datalist id={optionsId}>{containers.map(path => <option key={path} value={path} />)}</datalist>
    </label>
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
