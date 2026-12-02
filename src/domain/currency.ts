/** All supported denominations retain two decimal places in storage. */
export const CURRENCY_LABELS = {
  CNY: '人民币', USD: '美元', HKD: '港币', EUR: '欧元', GBP: '英镑',
  TWD: '新台币', CAD: '加元', AUD: '澳元',
} as const
export type Currency = keyof typeof CURRENCY_LABELS
export const CURRENCIES = Object.keys(CURRENCY_LABELS) as Currency[]
export const CURRENCY_SYMBOLS: Record<Currency,string> = {
  CNY: '¥', USD: 'US$', HKD: 'HK$', EUR: '€', GBP: '£', TWD: 'NT$', CAD: 'CA$', AUD: 'A$',
}
export function isCurrency(value: unknown): value is Currency {
  return typeof value === 'string' && Object.hasOwn(CURRENCY_LABELS, value)
}
