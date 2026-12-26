import { useEffect, useRef, useState } from 'react'
import type { Category } from '../domain/types'
import { matchRecognitionCategory, RECOGNITION_FIELDS, RECOGNITION_LABELS, RECOGNITION_MAX_IMAGES, validateRecognitionCandidate, type RecognitionCandidate, type RecognitionField, type RecognitionMode } from '../domain/recognition'
import { platformLabel, todayString } from '../domain/purchase'
import { prepareRecognitionImage, recognizeItemImages } from '../services/recognition'
import CategoryPicker from './CategoryPicker'
import PurchasePlatformPicker, { PlatformSymbol } from './PurchasePlatformPicker'
import { categoryPath } from '../domain/categoryTree'
import { getIconPath } from '../data/icons'
import DateField from './DateField'
import ModalSheet from './ModalSheet'
import SelectionCheck from './SelectionCheck'
import './recognitionCrop.css'

type SelectedImage = { id: number; file: File; image: string; original: string; width: number; height: number; cropped: boolean }

export default function AiRecognitionSheet({ open, onClose, categories, current, allowPurchaseInfo, onApply, initialFile }: {
  open: boolean
  initialFile?: File | null
  onClose: () => void
  categories: Category[]
  current: Record<RecognitionField, string>
  allowPurchaseInfo: boolean
  onApply: (values: Partial<RecognitionCandidate>) => void
}) {
  const [mode, setMode] = useState<RecognitionMode>('photo')
  const [images, setImages] = useState<SelectedImage[]>([])
  const [crop, setCrop] = useState({ top: 0, bottom: 100 })
  const [cropId, setCropId] = useState<number | null>(null)
  const [candidate, setCandidate] = useState<RecognitionCandidate | null>(null)
  const [selected, setSelected] = useState<RecognitionField[]>([])
  const [busy, setBusy] = useState<'preparing' | 'recognizing' | null>(null)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const imageId = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const albumInput = useRef<HTMLInputElement>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const cropHeading = useRef<HTMLHeadingElement>(null)
  const errorMessage = useRef<HTMLParagraphElement>(null)
  const hasCandidate = !!candidate
  const source = images.find(image => image.id === cropId)
  const cropOpen = !!source
  const needsCrop = images.find(image => image.height > image.width * 3.5 && !image.cropped)
  const availableCategories = categories.filter(category => category.deletedAt === null
    && !categories.some(child => child.deletedAt === null && child.parentId === category.id)
    && !!matchRecognitionCategory(category.name, categories))
  const matchedCategory = matchRecognitionCategory(candidate?.categoryName ?? null, availableCategories)
  const pickerClass = 'mt-1 flex min-h-11 w-full min-w-0 items-center gap-2 rounded-control bg-surface-sunken px-3 py-2 text-left text-body text-ink-primary press:opacity-70'
  const fields = RECOGNITION_FIELDS.filter(field => ['name', 'categoryName', 'note'].includes(field) || (mode === 'order' && allowPurchaseInfo))
  const inputClass = 'field-control mt-1 min-h-11 w-full min-w-0 rounded-control bg-surface-sunken px-3 text-[16px] text-ink-primary'

  const cancel = () => {
    generation.current++
    controller.current?.abort()
    setBusy(null)
  }
  useEffect(() => {
    if (!open) cancel()
    return () => { generation.current++; controller.current?.abort() }
  }, [open])
  useEffect(() => {
    if (!hasCandidate) return
    resultHeading.current?.focus({ preventScroll: true })
    resultHeading.current?.scrollIntoView({ block: 'start' })
  }, [hasCandidate])
  useEffect(() => {
    if (!cropOpen) return
    cropHeading.current?.focus({ preventScroll: true })
    cropHeading.current?.scrollIntoView({ block: 'start' })
  }, [cropOpen])
  useEffect(() => {
    if (!error) return
    errorMessage.current?.focus({ preventScroll: true })
    errorMessage.current?.scrollIntoView({ block: 'nearest' })
  }, [error])

  const startCrop = (image: SelectedImage) => {
    setCrop({ top: 0, bottom: Math.min(100, Math.max(1, Math.round(image.width * 2.5 / image.height * 100))) })
    setCropId(image.id)
    setError('')
  }
  const chooseFiles = async (files: File[]) => {
    if (!files.length) return
    if (images.length + files.length > RECOGNITION_MAX_IMAGES) {
      setError(`最多选择 ${RECOGNITION_MAX_IMAGES} 张图片，已选择的图片会保留。`)
      return
    }
    cancel()
    const run = ++generation.current
    setError(''); setBusy('preparing')
    const added: SelectedImage[] = []
    const errors: string[] = []
    try {
      for (const [index, file] of files.entries()) {
        try {
          const prepared = await prepareRecognitionImage(file)
          if (run !== generation.current) return
          added.push({ id: ++imageId.current, file, ...prepared, original: prepared.image, cropped: false })
        } catch (error) {
          if (run !== generation.current) return
          errors.push(`第 ${index + 1} 张：${error instanceof Error ? error.message : '无法读取图片。'}`)
        }
      }
      if (run !== generation.current) return
      if (added.length) {
        setImages(previous => [...previous, ...added])
        setCandidate(null); setSelected([])
        const longImage = added.find(image => image.height > image.width * 3.5)
        if (longImage) startCrop(longImage)
      }
      if (errors.length) setError(errors.join(' '))
    } finally { if (run === generation.current) setBusy(null) }
  }
  const chooseCurrent = useRef(chooseFiles)
  chooseCurrent.current = chooseFiles
  useEffect(() => {
    if (open && initialFile) void chooseCurrent.current([initialFile])
  }, [open, initialFile])

  const useCrop = async () => {
    if (!source) return
    const run = ++generation.current
    setError(''); setBusy('preparing')
    try {
      const prepared = await prepareRecognitionImage(source.file, crop)
      if (run !== generation.current) return
      if (prepared.height > prepared.width * 3.5) throw new Error('选区仍然过长，请缩小到商品名称、实付金额和日期所在的区域。')
      setImages(previous => previous.map(image => image.id === source.id ? { ...image, image: prepared.image, cropped: true } : image))
      setCandidate(null); setSelected([])
      const next = images.find(image => image.id !== source.id && image.height > image.width * 3.5 && !image.cropped)
      if (next) startCrop(next)
      else setCropId(null)
    } catch (error) {
      if (run === generation.current) setError(error instanceof Error ? error.message : '无法裁剪图片。')
    } finally { if (run === generation.current) setBusy(null) }
  }
  const removeImage = (id: number) => {
    setImages(previous => previous.filter(image => image.id !== id))
    if (cropId === id) setCropId(null)
    setCandidate(null); setSelected([]); setError('')
  }
  const recognize = async () => {
    if (!images.length || busy || needsCrop || cropOpen) return
    const run = ++generation.current
    const request = new AbortController()
    controller.current = request
    setCandidate(null); setSelected([]); setError(''); setBusy('recognizing')
    try {
      const names = [...new Set(availableCategories.map(category => category.name))].slice(0, 100)
      const result = await recognizeItemImages(images.map(image => image.image), mode, names, request.signal)
      if (run !== generation.current) return
      setCandidate(result)
      setSelected(fields.filter(field => result[field] !== null && !current[field]
        && (field !== 'categoryName' || !!matchRecognitionCategory(result.categoryName, availableCategories))))
    } catch (error) {
      if (run === generation.current && !request.signal.aborted) setError(error instanceof Error ? error.message : '识别失败，可以重试。')
    } finally { if (run === generation.current) setBusy(null) }
  }
  const close = () => { cancel(); onClose() }
  const edit = (field: RecognitionField, value: string) => {
    setCandidate(previous => previous && { ...previous, [field]: value || null })
    setSelected(values => value ? [...new Set([...values, field])] : values.filter(value => value !== field))
    setError('')
  }
  const apply = () => {
    if (!candidate || !selected.length) return
    try {
      const values = validateRecognitionCandidate(Object.fromEntries(selected.map(field => [field, candidate[field]])), mode)
      if (selected.some(field => values[field] === null)
        || (selected.includes('categoryName') && !matchRecognitionCategory(values.categoryName, availableCategories))) {
        setError('请检查已勾选的内容；金额最多两位小数，分类需从现有分类中选择。')
        return
      }
      onApply(Object.fromEntries(selected.map(field => [field, values[field]])))
      close()
    } catch { setError('请先勾选有效内容，也可以关闭识别并在表单中手动填写。') }
  }

  return <ModalSheet open={open} variant="picker" size={images.length || busy === 'preparing' ? 'tall' : 'content'} label="AI 辅助录入" onClose={close}
    onExited={() => { setImages([]); setCropId(null); setCandidate(null); setSelected([]); setError(''); setMode('photo') }}>
    <header className="flex shrink-0 items-center justify-between px-5 py-3">
      <h2 className="text-section text-ink-primary">AI 辅助录入</h2>
      <button data-modal-autofocus type="button" onClick={close} aria-label="关闭 AI 识别" className="sheet-action px-3 text-secondary text-ink-secondary">关闭</button>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4" data-ai-content>
      <p className="text-secondary leading-relaxed text-ink-tertiary">可多选或继续添加最多 {RECOGNITION_MAX_IMAGES} 张同一物品的图片。识别后请核对，填入表单后仍需保存。</p>
      <div className="mt-4 flex gap-2" role="group" aria-label="识别模式">
        {(['photo', 'order'] as const).map(value => <button key={value} type="button" aria-pressed={mode === value} disabled={!!busy}
          onClick={() => { setMode(value); setCandidate(null); setSelected([]); setError('') }}
          className={`press-row min-h-11 flex-1 rounded-control border px-3 text-secondary disabled:opacity-40 ${mode === value ? 'border-accent-line bg-accent-soft text-accent' : 'border-line bg-surface text-ink-secondary'}`}>
          {value === 'photo' ? '物品照片' : '订单截图'}
        </button>)}
      </div>
      <p className="mt-2 text-caption leading-relaxed text-ink-tertiary">{mode === 'photo'
        ? '拍摄或选择实物照片，识别名称、分类和外观；如需识别支付金额，请切换到订单截图。'
        : '可一起导入商品配置和支付截图，提取规格、实付金额、完整购买日期和平台。长截图请先裁剪。'}{!allowPurchaseInfo && '心愿物品仅填入名称、分类和备注。'}</p>
      <p className="mt-2 text-caption leading-relaxed text-ink-tertiary">点击开始后才将所选图片与分类名称发送至 Cloudflare AI；应用不保存原图，识别会消耗免费额度。</p>
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" data-ai-file="camera"
        onChange={event => { void chooseFiles(Array.from(event.target.files ?? [])); event.target.value = '' }} />
      <input ref={albumInput} type="file" accept="image/*" multiple className="hidden" data-ai-file="album"
        onChange={event => { void chooseFiles(Array.from(event.target.files ?? [])); event.target.value = '' }} />
      <div className="mt-4 flex gap-2">
        <button type="button" disabled={!!busy || cropOpen || images.length >= RECOGNITION_MAX_IMAGES} onClick={() => cameraInput.current?.click()} className="press-row min-h-11 flex-1 rounded-control border border-line bg-surface px-3 text-secondary text-ink-primary disabled:opacity-40">拍照</button>
        <button type="button" disabled={!!busy || cropOpen || images.length >= RECOGNITION_MAX_IMAGES} onClick={() => albumInput.current?.click()} className="press-row min-h-11 flex-1 rounded-control border border-line bg-surface px-3 text-secondary text-ink-primary disabled:opacity-40">{images.length ? '继续添加图片' : mode === 'photo' ? '选择物品照片' : '导入订单截图'}</button>
      </div>
      {cropOpen && source ? <section className="mt-4 rounded-card border border-line bg-surface p-3" aria-label="裁剪识别区域">
        <h3 ref={cropHeading} tabIndex={-1} className="text-item text-ink-primary outline-none">裁剪识别区域 · 第 {images.findIndex(image => image.id === source.id) + 1} 张</h3>
        <p className="mt-1 text-caption leading-relaxed text-ink-tertiary">移动上下边界，保留需要识别的商品区域。裁剪在本机完成，确认前不会上传。</p>
        <div className="mt-3 flex items-center gap-5">
          <div className="crop-preview relative shrink-0">
            <img src={source.original} alt="裁剪区域预览" className="block max-h-40 max-w-24 object-contain" />
            <div aria-hidden="true" className="crop-shade top-0" style={{ height: `${crop.top}%` }} />
            <div aria-hidden="true" className="crop-shade bottom-0" style={{ height: `${100 - crop.bottom}%` }} />
            <div aria-hidden="true" className="crop-selection" style={{ top: `${crop.top}%`, bottom: `${100 - crop.bottom}%` }} />
          </div>
          <div className="min-w-0 flex-1">
            <label className="block text-caption text-ink-secondary">上边界 {crop.top}%
              <input aria-label="裁剪上边界" aria-valuetext={`${crop.top}%`} type="range" min="0" max="99" value={crop.top} disabled={!!busy} className="block h-11 w-full rounded-control accent-accent"
                onChange={event => setCrop(value => ({ ...value, top: Math.min(Number(event.target.value), value.bottom - 1) }))} />
            </label>
            <label className="block text-caption text-ink-secondary">下边界 {crop.bottom}%
              <input aria-label="裁剪下边界" aria-valuetext={`${crop.bottom}%`} type="range" min="1" max="100" value={crop.bottom} disabled={!!busy} className="block h-11 w-full rounded-control accent-accent"
                onChange={event => setCrop(value => ({ ...value, bottom: Math.max(Number(event.target.value), value.top + 1) }))} />
            </label>
          </div>
        </div>
      </section> : images.length > 0 && <section className="mt-4" aria-label="待识别图片">
        <p aria-live="polite" className="text-caption text-ink-secondary">已选择 {images.length} / {RECOGNITION_MAX_IMAGES} 张</p>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {images.map((image, index) => <div key={image.id} className="min-w-0 rounded-card border border-line bg-surface p-2">
            <img src={image.image} alt={images.length === 1 ? '待识别图片预览' : `待识别图片 ${index + 1} 预览`} className="h-28 w-full rounded-control object-contain" />
            <p className="mt-1 text-caption text-ink-secondary">第 {index + 1} 张{image.height > image.width * 3.5 && !image.cropped ? ' · 待裁剪' : ''}</p>
            <div className="mt-1 flex gap-1">
              <button type="button" disabled={!!busy} onClick={() => startCrop(image)} aria-label={`裁剪第 ${index + 1} 张图片`} className="press-text min-h-11 flex-1 px-2 text-secondary text-accent disabled:opacity-40">裁剪</button>
              <button type="button" disabled={!!busy} onClick={() => removeImage(image.id)} aria-label={`移除第 ${index + 1} 张图片`} className="press-text min-h-11 flex-1 px-2 text-secondary text-ink-secondary disabled:opacity-40">移除</button>
            </div>
          </div>)}
        </div>
      </section>}
      {needsCrop && <p className="mt-2 text-caption leading-relaxed text-ink-tertiary">这是一张长截图，整张缩小会让文字难以辨认，请先选取局部区域。</p>}
      {error && <p ref={errorMessage} tabIndex={-1} role="alert" className="mt-4 rounded-control bg-danger-soft p-3 text-secondary leading-relaxed text-danger outline-none">{error}</p>}
      {candidate && <section className="mt-5" aria-label="识别结果">
        <h3 ref={resultHeading} tabIndex={-1} className="text-item text-ink-primary outline-none">识别完成，请核对</h3>
        <p className="mt-1 text-caption leading-relaxed text-ink-tertiary">已有内容默认保留；勾选后才替换。可直接修改结果，或补充没有识别到的字段。</p>
        {candidate.warnings.length > 0 && <p className="mt-2 rounded-control bg-surface-sunken p-3 text-caption leading-relaxed text-ink-secondary">{candidate.warnings.join(' ')}</p>}
        <div className="mt-3 divide-y divide-line rounded-card border border-line bg-surface px-3">
          {fields.map(field => {
            const unmatched = field === 'categoryName' && candidate.categoryName && !matchedCategory
            return <div key={field} data-ai-field={field} className="flex items-start gap-3 py-3 text-secondary text-ink-primary">
              <label className="flex min-h-11 min-w-11 items-center justify-center">
                <SelectionCheck aria-label={`填入${RECOGNITION_LABELS[field]}`} checked={selected.includes(field)} disabled={!candidate[field] || !!unmatched}
                  onChange={event => setSelected(values => event.target.checked ? [...values, field] : values.filter(value => value !== field))} />
              </label>
              <div className="min-w-0 flex-1">
                {field === 'purchaseDate' ? <p className="mb-1 text-caption text-ink-tertiary">购买日期{current[field] ? ' · 已有内容' : ''}</p>
                  : <label htmlFor={`ai-${field}`} className="block text-caption text-ink-tertiary">{RECOGNITION_LABELS[field]}{current[field] ? ' · 已有内容' : ''}</label>}
                {field === 'categoryName' ? <>
                  <CategoryPicker categories={categories} allowed={availableCategories} value={matchedCategory?.id ?? null}
                    onChange={id => edit(field, availableCategories.find(c => c.id === id)!.name)} onClear={() => edit(field, '')}>
                    {open => <button id="ai-categoryName" type="button" aria-haspopup="dialog" className={pickerClass} onClick={open}>
                      <img src={getIconPath(matchedCategory?.iconKey ?? 'other')} width="24" height="24" alt="" />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{matchedCategory ? categoryPath(categories, matchedCategory.id) : '请选择分类'}</span>
                      <span className="detail-select-chevron" aria-hidden="true" />
                    </button>}
                  </CategoryPicker>
                  {unmatched && <p className="mt-1 text-caption text-ink-tertiary">建议“{candidate.categoryName}”未匹配，请在上方选择现有分类。</p>}
                </> : field === 'purchasePlatform' ? <PurchasePlatformPicker value={candidate.purchasePlatform} onChange={value => edit(field, value ?? '')}>
                  {open => <button id="ai-purchasePlatform" type="button" aria-haspopup="dialog" className={pickerClass} onClick={open}>
                    <PlatformSymbol value={candidate.purchasePlatform} />
                    <span className="min-w-0 flex-1">{platformLabel(candidate.purchasePlatform) || '未识别，可选择'}</span>
                    <span className="detail-select-chevron" aria-hidden="true" />
                  </button>}
                </PurchasePlatformPicker> : field === 'purchaseDate' ? <DateField label="识别购买日期" value={candidate.purchaseDate ?? ''} max={todayString()} onChange={value => edit(field, value)} />
                  : field === 'note' ? <textarea id={`ai-${field}`} value={candidate.note ?? ''} maxLength={1000} rows={2} placeholder="未识别，可补充" className={`${inputClass} py-2`} onChange={event => edit(field, event.target.value)} />
                  : <input id={`ai-${field}`} value={candidate[field] ?? ''} maxLength={field === 'name' ? 100 : 14} inputMode={field === 'priceText' ? 'decimal' : 'text'} placeholder="未识别，可补充" className={inputClass} onChange={event => edit(field, event.target.value)} />}
              </div>
            </div>
          })}
        </div>
      </section>}
    </div>
    <footer data-ai-actions className="shrink-0 border-t border-line bg-surface-raised px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
      {busy && <p role="status" className="mb-2 text-secondary text-ink-secondary">{busy === 'preparing' ? '正在准备图片…' : '正在识别，请稍候，通常需要数秒至一分钟…'}</p>}
      {!busy && <p className="mb-2 text-caption text-ink-tertiary">{candidate ? selected.length ? `已选择 ${selected.length} 项，填入后请在表单中保存。` : '请勾选或补充要填入的内容，也可关闭后手动填写。' : cropOpen ? '确认区域后，再点击开始识别。' : needsCrop ? '长截图请先裁剪商品区域。' : images.length ? `${images.length} 张图片已准备好，点击开始识别。` : '请选择图片；选择后不会自动上传。'}</p>}
      <div className="flex gap-2">
        {busy === 'recognizing' ? <button type="button" onClick={cancel} className="press-row min-h-11 w-full rounded-control border border-line bg-surface text-secondary text-ink-primary">取消识别</button>
          : cropOpen && source ? <>
            <button type="button" disabled={!!busy} onClick={() => setCropId(null)} className="press-row min-h-11 rounded-control border border-line px-3 text-secondary text-ink-secondary disabled:opacity-40">取消裁剪</button>
            <button type="button" disabled={!!busy} onClick={() => void useCrop()} className="press-solid min-h-11 flex-1 rounded-control bg-ink-solid px-3 text-secondary text-ink-inverse disabled:opacity-40">使用此区域</button>
          </> : <>
            <button type="button" disabled={!images.length || !!busy} onClick={() => needsCrop ? startCrop(needsCrop) : void recognize()}
              className={`min-h-11 flex-1 rounded-control px-3 text-secondary font-medium disabled:opacity-40 ${candidate ? 'press-row border border-line bg-surface text-ink-primary' : 'press-solid bg-ink-solid text-ink-inverse'}`}>{needsCrop ? '裁剪图片' : candidate ? '重新识别' : '开始识别'}</button>
            {candidate && <button type="button" disabled={selected.length === 0} onClick={apply} className="press-solid min-h-11 flex-1 rounded-control bg-ink-solid px-3 text-secondary font-medium text-ink-inverse disabled:opacity-40">填入表单</button>}
          </>}
      </div>
    </footer>
  </ModalSheet>
}
