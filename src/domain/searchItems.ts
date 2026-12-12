import type { Category, Item, ItemTag, Tag } from './types'
import { categoryPath } from './categoryTree'

export interface SearchHit {
  item: Item
  score: number
  /** 命中来源说明，用于结果行展示 */
  matchedVia: string
}

interface Field {
  key: string
  label: string
  score: number
}

export function isSearchableItem(item: Item): boolean {
  return item.deletedAt === null && item.recordKind === undefined
}

// 仅折叠搜索键，显示与存储仍使用原文。型号中的空格可有可无。
function compact(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

/** 列表和全局搜索共用命中规则。每次查询只关联一次标签，按需缓存完整分类路径。 */
export function createItemMatcher(
  query: string,
  categories: Category[],
  tags: Tag[],
  itemTags: ItemTag[],
): ((item: Item) => SearchHit | null) | null {
  const terms = query.normalize('NFKC').trim().toLowerCase().split(/\s+/)
  const phrase = terms.join('')
  if (!phrase) return null

  const tagById = new Map(tags.map((tag) => [tag.id, {
    key: compact('#' + tag.name), label: '标签 #' + tag.name, score: 40,
  }]))
  const tagsByItem = new Map<string, Field[]>()
  for (const link of itemTags) {
    const tag = tagById.get(link.tagId)
    if (!tag) continue
    const list = tagsByItem.get(link.itemId) ?? []
    list.push(tag)
    tagsByItem.set(link.itemId, list)
  }
  const activeCategories = categories.filter(c => c.deletedAt === null)
  const paths = new Map<string, Field>()

  return (item) => {
    if (!isSearchableItem(item)) return null
    const name = compact(item.name)
    if (name.includes(phrase)) {
      const score = name === phrase ? 100 : name.startsWith(phrase) ? 80 : 60
      return { item, score, matchedVia: '名称匹配' }
    }

    let category = paths.get(item.categoryId)
    if (!category) {
      const path = categoryPath(activeCategories, item.categoryId)
      category = { key: compact(path), label: '分类 ' + path, score: 30 }
      paths.set(item.categoryId, category)
    }
    const fields: Field[] = [
      { key: name, label: '名称匹配', score: 50 },
      ...(tagsByItem.get(item.id) ?? []),
      category,
    ]
    if (item.containerPath) {
      fields.push({ key: compact(item.containerPath), label: '位置 ' + item.containerPath, score: 20 })
    }
    if (item.note) fields.push({ key: compact(item.note), label: '备注', score: 10 })

    // 多词按最弱命中排序，允许跨字段、倒序。备注内容不直接展示。
    const sources = new Set<string>()
    let score = 50
    for (const term of terms) {
      const hit = fields.find(field => field.key.includes(term))
      if (!hit) return null
      score = Math.min(score, hit.score)
      sources.add(hit.label)
    }
    return { item, score, matchedVia: [...sources].join(' · ') }
  }
}

export function searchItems(
  query: string,
  items: Item[],
  categories: Category[],
  tags: Tag[],
  itemTags: ItemTag[],
): SearchHit[] {
  const match = createItemMatcher(query, categories, tags, itemTags)
  if (!match) return []
  const hits: SearchHit[] = []
  for (const item of items) {
    const hit = match(item)
    if (hit) hits.push(hit)
  }
  return hits.sort((a, b) => b.score - a.score || b.item.createdAt.localeCompare(a.item.createdAt))
}
