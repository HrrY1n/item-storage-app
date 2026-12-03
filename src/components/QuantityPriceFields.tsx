import { CURRENCIES, CURRENCY_LABELS, CURRENCY_SYMBOLS, type Currency } from '../domain/currency'
import { useId, useState } from 'react'
import { MAX_QUANTITY } from '../domain/itemInventory'

interface Props {
  currency?: Currency
  setCurrency?: (value: Currency) => void
  quantity: number
  setQuantity: (quantity: number) => void
  priceText: string
  setPriceText: (text: string) => void
  priceIsTotal: boolean
  setPriceIsTotal: (value: boolean) => void
  includePrice: boolean
}

export default function QuantityPriceFields({ quantity, setQuantity, priceText, setPriceText, priceIsTotal, setPriceIsTotal, includePrice, currency = 'CNY', setCurrency }: Props) {
  const [manual, setManual] = useState(false)
  const [draft, setDraft] = useState(String(quantity))
  const priceId = useId()
  return <div className="form-number-fields">
    <div className="form-number-card">
      <p className="mb-2 text-caption text-ink-tertiary">数量</p>
      <div className="form-counter field-shell">
        {manual ? <input type="text" aria-label="物品数量" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={draft}
          onFocus={event => event.target.select()} onChange={event => {
            if (!/^\d{0,4}$/.test(event.target.value)) return
            setDraft(event.target.value)
            if (Number(event.target.value) >= 1 && Number(event.target.value) <= MAX_QUANTITY) setQuantity(Number(event.target.value))
          }} onBlur={() => setDraft(String(quantity))} /> : <>
          <button type="button" aria-label="减少数量" disabled={quantity <= 1} onClick={() => setQuantity(quantity - 1)}>−</button>
          <output aria-label="物品数量" aria-live="polite">{quantity}</output>
          <button type="button" aria-label="增加数量" disabled={quantity >= MAX_QUANTITY} onClick={() => setQuantity(quantity + 1)}>＋</button>
        </>}
      </div>
      <label className="form-toggle"><span>手动输入</span><input type="checkbox" role="switch" checked={manual} onChange={event => { setDraft(String(quantity)); setManual(event.target.checked) }}/></label>
    </div>
    {includePrice && <div className="form-number-card">
      <label htmlFor={priceId} className="mb-2 block text-caption text-ink-tertiary">{priceIsTotal ? '总价' : '单价'}</label>
      <div className="form-counter field-shell">{setCurrency ? <select className="max-w-[58px] shrink-0 bg-transparent text-secondary" aria-label="货币" value={currency} onChange={e => setCurrency(e.target.value as Currency)}>
          {CURRENCIES.map(code => <option key={code} value={code} aria-label={CURRENCY_LABELS[code]}>{code}</option>)}
        </select> : <span className="pl-1 text-ink-tertiary">{CURRENCY_SYMBOLS[currency]}</span>}
        <input id={priceId} aria-label={priceIsTotal ? '购买总价' : '购买单价'} inputMode="decimal" value={priceText} placeholder="0.00" className="text-right" onChange={e => setPriceText(e.target.value)} />
      </div>
      <label className="form-toggle"><span>总价模式</span><input type="checkbox" role="switch" checked={priceIsTotal} onChange={e => setPriceIsTotal(e.target.checked)} /></label>
    </div>}
  </div>
}
