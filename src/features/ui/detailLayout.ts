export const detailSections = {
  purchase: '详细信息',
  usage: '使用统计',
  warranty: '保修追踪',
  expenses: '附加花费',
  photos: '物品照片',
  disposal: '处置信息',
  tags: '标签',
  note: '备注',
  timeline: '时间线',
} as const

export type DetailSection = keyof typeof detailSections
export type DetailLayout = { order: DetailSection[]; hidden: DetailSection[]; quickQuantity: boolean }
const all = Object.keys(detailSections) as DetailSection[]
const key = 'pil.itemDetailLayout'
const known = (input: unknown): DetailSection[] => Array.isArray(input)
  ? [...new Set(input.filter((id): id is DetailSection => typeof id === 'string' && Object.hasOwn(detailSections, id)))]
  : []

export function loadDetailLayout(): DetailLayout {
  let saved: Partial<DetailLayout> = {}
  try { saved = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {} } catch { /* 首次使用或本机偏好不可读 */ }
  return {
    order: [...new Set([...known(saved.order), ...all])],
    hidden: known(saved.hidden),
    quickQuantity: saved.quickQuantity === true,
  }
}

export function persistDetailLayout(layout: DetailLayout): boolean {
  try { localStorage.setItem(key, JSON.stringify(layout)); return true } catch { return false }
}
