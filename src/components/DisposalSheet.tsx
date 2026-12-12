import { CURRENCY_SYMBOLS } from '../domain/currency'
import { useEffect, useState } from 'react'
import ModalLayer from './ModalLayer'
import DateField from './DateField'
import { DISPOSAL_METHODS, DISPOSAL_METHOD_LABELS, effectiveCostCents, validateDisposal } from '../domain/lifecycle'
import type { DisposalMethod, Item } from '../domain/types'
import { formatCents, parsePriceInput, todayString, validatePriceInput } from '../domain/purchase'
import { useUpdateGuard } from '../features/pwa/PwaUpdateContext'

export interface DisposalResult {
  disposedAt: string
  disposalMethod: DisposalMethod
  salePriceCents: number | null
  disposalNote: string | null
}


/**
 * 处置物品面板。
 *
 * 出售金额对应整条物品记录，其他处置方式不带出售金额。
 * 不同方式可以保留各自的输入草稿，确认时只提交当前方式的字段。
 * 处置日期默认今天，且不允许早于购买日期。
 */
export default function DisposalSheet({
  open,
  item,
  onSubmit,
  initialMethod = 'sold',
  onClose,
}: {
  open: boolean
  item: Item
  initialMethod?: DisposalMethod
  onSubmit: (result: DisposalResult) => void | Promise<void>
  onClose: () => void
}) {
  const [method, setMethod] = useState<DisposalMethod>('sold')
  const [disposedAt, setDisposedAt] = useState(todayString())
  const [saleText, setSaleText] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // 面板打开期间（用户可能已输入出售金额）不允许自动刷新
  useUpdateGuard(open, 'disposal-sheet')

  useEffect(() => {
    if (!open) return
    setMethod(initialMethod)
    setDisposedAt(todayString())
    setSaleText('')
    setNote('')
    setError(null)
    setBusy(false)
  }, [open, item.id, initialMethod])

  if (!open) return null

  const quantity = item.quantity ?? 1
  const salePriceCents = method === 'sold' ? parsePriceInput(saleText) : null
  const net = salePriceCents === null ? null : effectiveCostCents({ ...item, status: 'disposed', disposalMethod: 'sold', salePriceCents })
  const close = () => { if (!busy) onClose() }

  const handleSubmit = async () => {
    if (busy) return
    const amountError = method === 'sold' ? validatePriceInput(saleText, '出售金额') : null
    if (amountError) { setError(amountError); return }
    const check = validateDisposal({
      disposedAt,
      purchaseDate: item.purchaseDate,
      disposalMethod: method,
      salePriceCents,
    })
    if (!check.ok) {
      setError(check.error ?? '输入有误')
      return
    }
    setBusy(true)
    try {
      await onSubmit({
        disposedAt,
        disposalMethod: method,
        salePriceCents,
        disposalNote: method === 'other' && note.trim() ? note.trim() : null,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
      setBusy(false)
    }
  }

  return <ModalLayer open label="处置物品" onClose={close} fitKeyboard>
    <div className="absolute inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="dialog-scrim" onClick={close} />
      <div className="animate-sheet-up relative max-h-[calc(100%-max(12px,env(safe-area-inset-top)))] w-full max-w-[420px] overflow-y-auto overscroll-contain rounded-t-sheet border border-line bg-surface-raised p-5 pb-[calc(24px+env(safe-area-inset-bottom))] shadow-sheet sm:max-h-full sm:animate-pop-in sm:rounded-sheet sm:pb-5">
        <div className="mx-auto mb-4 h-1 w-9 rounded-pill bg-line-strong sm:hidden" />

        <h2 tabIndex={-1} data-modal-autofocus className="text-section text-ink-primary outline-none">处置物品</h2>
        <p className="mt-1 truncate text-caption text-ink-tertiary">{item.name}</p>
        {quantity > 1 && <p className="mt-1 text-secondary font-medium text-ink-primary">本次处置全部 {quantity} 件</p>}

        <div className="mt-5">
          <p className="mb-2 text-label text-ink-tertiary">处置方式</p>
          <div className="flex gap-2">
            {DISPOSAL_METHODS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => { setMethod(m); setError(null) }}
                aria-pressed={method === m}
                className="choice-chip min-h-11 flex-1 rounded-control text-secondary"
              >
                {DISPOSAL_METHOD_LABELS[m]}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-label text-ink-tertiary">处置日期</p>
          <DateField
            label="处置日期"
            value={disposedAt}
            min={item.purchaseDate ?? undefined}
            max={todayString()}
            onChange={value => { setDisposedAt(value); setError(null) }}
          />
        </div>

        {method === 'sold' && (
          <div className="mt-4">
            <p className="mb-2 text-label text-ink-tertiary">{quantity > 1 ? '出售总额' : '出售金额'}</p>
            <div className="field-shell flex h-11 items-center gap-2 rounded-control bg-surface px-3 transition-colors">
              <span className="text-body text-ink-tertiary">{CURRENCY_SYMBOLS[item.currency ?? 'CNY']}</span>
              <input
                aria-label={quantity > 1 ? '出售总额' : '出售金额'}
                value={saleText}
                onChange={e => { setSaleText(e.target.value); setError(null) }}
                placeholder="0.00（留空则不计算净成本）"
                inputMode="decimal"
                className="num min-w-0 flex-1 bg-transparent text-body text-ink-primary outline-none placeholder:text-ink-faint"
              />
            </div>
            <p aria-live="polite" className="mt-1.5 break-words text-caption text-ink-tertiary">
              {net === null ? '允许填 0。未记录总投入或出售金额时，不计算净成本。'
                : `实际持有成本 ${formatCents(net, item.currency)}${net < 0 ? '（售价高于总投入）' : ''}`}
            </p>
          </div>
        )}

        {method === 'other' && (
          <div className="mt-4">
            <p className="mb-2 text-label text-ink-tertiary">处置备注</p>
            <input
              aria-label="处置备注"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：赠送给朋友 / 损坏报废 / 回收"
              className="field-control h-11 w-full rounded-control bg-surface px-3 text-body text-ink-primary outline-none transition-colors placeholder:text-ink-faint"
            />
          </div>
        )}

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
            {busy ? '处理中…' : '确认处置'}
          </button>
        </div>
      </div>
    </div>
  </ModalLayer>
}
