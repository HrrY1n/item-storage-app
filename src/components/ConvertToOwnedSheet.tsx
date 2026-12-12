import { CURRENCY_SYMBOLS } from '../domain/currency'
import { useState } from 'react'
import ModalLayer from './ModalLayer'
import type { Item, PurchasePlatform } from '../domain/types'
import { PURCHASE_PLATFORMS, calculateTotalCostCents, formatCents, parsePriceInput, platformLabel, todayString, validatePriceInput } from '../domain/purchase'
import { conversionDraft } from '../features/ui/detailDraft'
import { useUpdateGuard } from '../features/pwa/PwaUpdateContext'
import DateField from './DateField'
import WarrantyInput from './WarrantyInput'
import { validateWarranty, warrantyDate } from '../domain/warranty'

export interface PurchaseInput {
  purchaseDate: string | null
  purchasePriceCents: number | null
  additionalCostCents: number | null
  purchasePlatform: PurchasePlatform | null
  warrantyExpiresAt: string | null
}

/** 每次打开都从当前心愿记录创建草稿，取消时随面板丢弃。 */
export default function ConvertToOwnedSheet({
  item,
  onSubmit,
  onClose,
}: {
  item: Item
  onSubmit: (input: PurchaseInput) => void | Promise<void>
  onClose: () => void
}) {
  const [draft, setDraft] = useState(() => conversionDraft(item))
  const { purchaseDate, priceText, extraText, platform, warranty } = draft
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useUpdateGuard(true, 'convert-sheet')
  const patch = (change: Partial<typeof draft>) => {
    setDraft(current => ({ ...current, ...change }))
    setError(null)
  }
  const quantity = item.quantity ?? 1
  const priceLabel = item.purchasePriceIsTotal ? '购买总价' : '购买单价'
  const purchasePriceCents = parsePriceInput(priceText)
  const additionalCostCents = parsePriceInput(extraText)
  const amountError = validatePriceInput(priceText, '购买价格') ?? validatePriceInput(extraText, '附加花费')
  const total = amountError ? null : calculateTotalCostCents(purchasePriceCents, additionalCostCents, quantity, item.purchasePriceIsTotal)
  const close = () => { if (!busy) onClose() }
  const handleSubmit = async () => {
    if (busy) return
    const validationError = amountError ?? validateWarranty(purchaseDate, warranty)
    if (validationError) {
      setError(validationError)
      return
    }
    setBusy(true)
    try {
      await onSubmit({
        purchaseDate: purchaseDate || null,
        purchasePriceCents,
        additionalCostCents,
        purchasePlatform: platform,
        warrantyExpiresAt: warrantyDate(purchaseDate, warranty),
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
      setBusy(false)
    }
  }

  const fieldShell =
    'field-shell flex h-11 items-center gap-2 rounded-control bg-surface px-3 transition-colors'

  return <ModalLayer open label="转为持有" onClose={close} fitKeyboard>
    <div className="absolute inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="dialog-scrim" onClick={close} />
      <div className="animate-sheet-up relative max-h-[calc(100%-max(12px,env(safe-area-inset-top)))] w-full max-w-[420px] overflow-y-auto overscroll-contain rounded-t-sheet border border-line bg-surface-raised p-5 pb-[calc(24px+env(safe-area-inset-bottom))] shadow-sheet sm:max-h-full sm:animate-pop-in sm:rounded-sheet sm:pb-5">
        <div className="mx-auto mb-4 h-1 w-9 rounded-pill bg-line-strong sm:hidden" />

        <h2 tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">转为持有</h2>
        <p className="mt-1 truncate text-caption text-ink-tertiary">{item.name}</p>
        {quantity > 1 && <p className="mt-1 text-caption text-ink-secondary">共 {quantity} 件，{item.purchasePriceIsTotal ? '请填写整单总价' : '请填写每件的单价'}。附加花费只计一次。</p>}

        <div className="mt-5">
          <p className="mb-2 text-label text-ink-tertiary">购买日期</p>
          <DateField label="购买日期" value={purchaseDate} max={todayString()} onChange={purchaseDate => patch({ purchaseDate })} />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <p className="mb-2 text-label text-ink-tertiary">{priceLabel}</p>
            <div className={fieldShell}>
              <span className="text-body text-ink-tertiary">{CURRENCY_SYMBOLS[item.currency ?? 'CNY']}</span>
              <input
                aria-label={priceLabel}
                value={priceText}
                onChange={e => patch({ priceText: e.target.value })}
                placeholder="0.00"
                inputMode="decimal"
                className="num min-w-0 flex-1 bg-transparent text-body text-ink-primary outline-none placeholder:text-ink-faint"
              />
            </div>
          </div>
          <div>
            <p className="mb-2 text-label text-ink-tertiary">附加花费</p>
            <div className={fieldShell}>
              <span className="text-body text-ink-tertiary">{CURRENCY_SYMBOLS[item.currency ?? 'CNY']}</span>
              <input
                aria-label="附加花费"
                value={extraText}
                onChange={e => patch({ extraText: e.target.value })}
                placeholder="0.00"
                inputMode="decimal"
                className="num min-w-0 flex-1 bg-transparent text-body text-ink-primary outline-none placeholder:text-ink-faint"
              />
            </div>
          </div>
        </div>
        {total !== null && <p aria-live="polite" className="num mt-3 break-words text-secondary text-accent">总投入 {formatCents(total, item.currency)}</p>}

        <div className="mt-4">
          <p className="mb-2 text-label text-ink-tertiary">购买平台</p>
          <div className="flex flex-wrap gap-1.5">
            {PURCHASE_PLATFORMS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => patch({ platform: platform === p ? null : p })}
                aria-pressed={platform === p}
                className="choice-chip choice-tick min-h-11 rounded-control text-secondary"
              >
                {platformLabel(p)}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <WarrantyInput purchaseDate={purchaseDate} value={warranty} onChange={warranty => patch({ warranty })} />
        </div>

        {error && <p role="alert" className="mt-3 text-caption text-danger">{error}</p>}

        <div className="mt-6 flex gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={close}
            className="flex h-11 flex-1 items-center justify-center rounded-control border border-line bg-surface text-secondary text-ink-secondary transition-opacity active:opacity-70"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={busy}
            className="flex h-11 flex-1 items-center justify-center rounded-control bg-ink-solid text-secondary font-medium text-ink-inverse transition-opacity active:opacity-70 disabled:opacity-40"
          >
            {busy ? '处理中…' : '确认购入'}
          </button>
        </div>
      </div>
    </div>
  </ModalLayer>
}
