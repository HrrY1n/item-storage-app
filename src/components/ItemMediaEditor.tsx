import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Asset, Category } from '../domain/types'
import { MAX_ITEM_PHOTOS } from '../domain/itemInventory'
import { getIconPath, presetIconOfAssetId } from '../data/icons'
import { makeEmojiCover, pickItemImage } from '../services/itemMedia'
import IconPickerSheet from './IconPickerSheet'
import './item-form-media.css'

/** Draft files belong to the editor until its transaction commits. */
export function useDraftMedia(assets: Asset[]) {
  const cache = useRef(new Map<string, string>())
  const [urls, setUrls] = useState<Map<string, string>>(() => new Map())
  useLayoutEffect(() => {
    const current = cache.current
    const next = new Map<string, string>()
    for (const asset of assets) {
      if (asset.blob) next.set(asset.id, current.get(asset.id) ?? URL.createObjectURL(asset.blob))
    }
    for (const [id, url] of current) if (!next.has(id)) URL.revokeObjectURL(url)
    cache.current = next
    setUrls(next)
  }, [assets])
  useLayoutEffect(() => () => {
    for (const url of cache.current.values()) URL.revokeObjectURL(url)
    cache.current.clear()
  }, [])
  return urls
}

interface Props {
  iconAssetId: string
  onCover: (id: string) => void
  iconUrl: string
  categories: Category[]
  categoryId: string | null
  photoAssetIds: string[]
  onPhotos: (ids: string[]) => void
  onAsset: (asset: Asset) => void
  assetUrls: Map<string,string>
  onRecognize: () => void
  onError: (message: string) => void
  onBusyChange?: (busy: boolean) => void
  variant?: 'detail'
  footer?: ReactNode
  children: ReactNode
}

export default function ItemMediaEditor({ iconAssetId, onCover, iconUrl, categories, categoryId, photoAssetIds, onPhotos, onAsset, assetUrls, onRecognize, onError, onBusyChange, variant, footer, children }: Props) {
  const [expanded, setExpanded] = useState(variant === 'detail')
  const [source, setSource] = useState<'category' | 'emoji' | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const picking = useRef(false)
  const [emoji, setEmoji] = useState('')
  const chooserId = useId()
  const coverTrigger = useRef<HTMLButtonElement>(null)
  const restoreCoverFocus = useRef(false)
  useEffect(() => {
    if (!expanded && restoreCoverFocus.current) {
      coverTrigger.current?.focus({preventScroll: true})
      restoreCoverFocus.current = false
    }
  }, [expanded])
  const selectedCategory = categories.find(category => category.id === categoryId)
  const coverCategories = categories.filter(category => category.parentId === null || category.id === categoryId)
  const selectCover = (id: string) => {
    onCover(id)
    restoreCoverFocus.current = expanded
    setExpanded(false)
    setSource(null)
  }
  const pick = async (action: 'cover' | 'attach' | 'sticker' | 'emoji', symbol?: string) => {
    if (picking.current || (action === 'attach' && photoAssetIds.length >= MAX_ITEM_PHOTOS)) return
    picking.current = true
    setBusy(true)
    onBusyChange?.(true)
    try {
      const asset = action === 'emoji' ? await makeEmojiCover(symbol!) : await pickItemImage(action === 'sticker' ? 'sticker' : 'photo')
      if (!asset) return
      onAsset(asset)
      if (action === 'attach') onPhotos([...photoAssetIds, asset.id])
      else selectCover(asset.id)
    } catch (error) {
      onError(error instanceof Error ? error.message : '无法使用这张图片')
    } finally {
      picking.current = false
      setBusy(false)
      onBusyChange?.(false)
    }
  }
  return <div className="item-media-editor">
    <section className="form-identity hero-surface">
      <button type="button" ref={coverTrigger} disabled={busy} onClick={() => setExpanded(!expanded)} className="form-cover" aria-label="更换物品图标" aria-expanded={expanded} aria-controls={chooserId}>
        <img src={iconUrl} alt="" className="h-full w-full object-contain" draggable={false} />
        <span className="sr-only">{presetIconOfAssetId(iconAssetId)?.label ?? '自定义图片'}，点击本行更换图标</span>
        <span className="form-cover-edit" aria-hidden>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 16 16.5 3.5a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5ZM14 6l4 4"/>
          </svg>
        </span>
      </button>
      <div className="form-identity-fields">{children}</div>
      {variant === 'detail' && <div className="mt-2 flex gap-2">
        <button type="button" className="press-row detail-cover-action" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '⌃ 收起' : '⌄ 图标'}</button>
        <button type="button" className="press-row detail-cover-action" disabled={busy} onClick={() => void pick('sticker')}>✂ 贴纸</button>
      </div>}
      {footer}
    </section>
    {expanded && <section id={chooserId} aria-label="封面来源" className="cover-chooser">
      <div className="cover-sources">
        <button type="button" aria-expanded={source === 'category'} onClick={() => setSource(source === 'category' ? null : 'category')}>分类</button>
        <button type="button" aria-expanded={source === 'emoji'} onClick={() => setSource(source === 'emoji' ? null : 'emoji')}>Emoji</button>
        <button type="button" disabled={busy} onClick={() => void pick('cover')}>相册</button>
        <button type="button" onClick={() => setLibraryOpen(true)}>图标库</button>
      </div>
      {source === 'category' && <div className="category-covers" aria-label="分类图标">
        {(selectedCategory ? [selectedCategory, ...coverCategories.filter(category => category !== selectedCategory)] : coverCategories).map(category => <button
          key={category.id} type="button" onClick={() => selectCover('preset-' + (category.iconKey ?? 'other'))}><img src={getIconPath(category.iconKey ?? 'other')} alt=""/>{category.name}</button>)}
      </div>}
      {source === 'emoji' && <div className="emoji-covers">
        <div className="flex flex-wrap gap-1">{['⌚','🎧','📱','🎒','📚','👟','🧸','🏷️'].map(symbol =>
          <button type="button" key={symbol} disabled={busy} onClick={() => void pick('emoji', symbol)} className="press-icon h-11 w-11 text-2xl" aria-label={'使用 ' + symbol}>{symbol}</button>)}</div>
        <div className="flex items-center gap-2">
          <input aria-label="输入 Emoji" placeholder="输入 Emoji" value={emoji} maxLength={40} onChange={event => setEmoji(event.target.value)}
            className="field-control h-11 min-w-0 flex-1 rounded-control bg-surface-sunken px-3 text-base"/>
          <button type="button" disabled={busy || !emoji.trim()} onClick={() => void pick('emoji', emoji.trim())} className="press-text h-11 px-3 text-secondary text-accent disabled:opacity-40">使用</button>
        </div>
      </div>}
    </section>}
    <div className="media-actions" aria-label="物品图片操作">
      <button type="button" data-ai-entry onClick={onRecognize}>
        <svg aria-hidden viewBox="0 0 24 24"><path d="m10 4 2.2 6.8L19 13l-6.8 2.2L10 22l-2.2-6.8L1 13l6.8-2.2L10 4ZM19 2v6m-3-3h6"/></svg>AI 自动识别</button>
      <button type="button" disabled={busy || photoAssetIds.length >= MAX_ITEM_PHOTOS} onClick={() => void pick('attach')}>
        <svg aria-hidden viewBox="0 0 24 24"><path d="M4 6h4l1.5-2h5l1.5 2h4a1 1 0 0 1 1 1v12H3V7z"/><circle cx="12" cy="12" r="4"/></svg>添加照片</button>
      <button type="button" disabled={busy} onClick={() => void pick('sticker')}>
        <svg aria-hidden viewBox="0 0 24 24"><circle cx="5" cy="6" r="2.5"/><circle cx="5" cy="18" r="2.5"/><path d="m7 7 14 11M7 17 21 6"/></svg>创建贴纸</button>
    </div>
    {photoAssetIds.length > 0 && <ul className="form-photo-strip" aria-label="物品照片">
      {photoAssetIds.map((id, index) => <li key={id}>
        {assetUrls.get(id) ? <img src={assetUrls.get(id)} alt={'物品照片 ' + (index + 1)}/> : <span className="text-caption text-ink-tertiary">照片 {index + 1}</span>}
        <button type="button" disabled={busy} aria-label={'移除照片 ' + (index + 1)} onClick={() => onPhotos(photoAssetIds.filter(key => key !== id))}>×</button>
      </li>)}
    </ul>}
    <IconPickerSheet open={libraryOpen} value={iconAssetId} onClose={() => setLibraryOpen(false)} onSelect={selectCover}/>
  </div>
}
