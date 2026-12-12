import type { Location } from 'react-router'
import { collectSubtreeIds } from '../../domain/categoryTree'
import type { Category } from '../../domain/types'
import { readListSessionState } from './listSessionState'

/** 新增只继承当前入口的意图，不能把别的页面留在会话里的筛选带过来。 */
export function creationContext(background: Location | undefined) {
  const path = background?.pathname
  const list = path === '/items' ? readListSessionState() : undefined
  const fromCategory = path?.match(/^\/categories\/([^/]+)\/?$/)?.[1]
  let categoryId = list?.categoryId ?? null
  if (fromCategory) {
    try { categoryId = decodeURIComponent(fromCategory) } catch { categoryId = null }
  }
  return {
    categoryId,
    categoryPage: !!fromCategory,
    status: list?.status === 'wishlist' ? 'wishlist' as const : 'owned' as const,
  }
}

export function belongsToSource(context: ReturnType<typeof creationContext>, categories: Category[], savedCategory: string) {
  return context.categoryPage && !!context.categoryId && categories.some(c => c.id === context.categoryId)
    && collectSubtreeIds(categories, context.categoryId).has(savedCategory)
}
