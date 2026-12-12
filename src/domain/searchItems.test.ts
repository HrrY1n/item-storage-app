import { describe, expect, it } from 'vitest'
import type { Category, Item, ItemTag, Tag } from './types'
import { searchItems } from './searchItems'

const categories: Category[] = [
  { id: 'c-root', parentId: null, name: '数码与电子', sortOrder: 1, createdAt: '', updatedAt: '', deletedAt: null },
  { id: 'c-audio', parentId: 'c-root', name: '音频设备', sortOrder: 1, createdAt: '', updatedAt: '', deletedAt: null },
]
const tags: Tag[] = [
  { id: 't-apple', name: 'Apple', nameNormalized: 'apple', createdAt: '', updatedAt: '' },
]
const itemTags: ItemTag[] = [{ itemId: 'i-tag', tagId: 't-apple' }]

function item(id: string, name: string, note = ''): Item {
  return {
    id,
    name,
    categoryId: 'c-audio',
    note,
    iconAssetId: 'preset-other',
    sourceType: 'preset',
    purchaseDate: null,
    purchasePriceCents: null,
    additionalCostCents: null,
    purchasePlatform: null,
    status: 'owned',
    warrantyExpiresAt: null,
    disposedAt: null,
    disposalMethod: null,
    salePriceCents: null,
    disposalNote: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    deletedAt: null,
  }
}

const items = [
  item('i-exact', 'apple'),
  item('i-prefix', 'Apple Watch'),
  item('i-contains', '我的apple备用机'),
  item('i-tag', '手机'),
  item('i-cat', '耳机'),
  item('i-note', '键盘', '配 apple 设备使用'),
  item('i-none', '无关物品'),
]

describe('searchItems 排序优先级', () => {
  it('名称完全匹配 > 前缀 > 包含 > 标签 > 分类 > 备注', () => {
    // 分类匹配用「音频」命中；标签用「apple」命中
    const hits = searchItems('apple', items, categories, tags, itemTags)
    const order = hits.map((h) => h.item.id)
    expect(order).toEqual(['i-exact', 'i-prefix', 'i-contains', 'i-tag', 'i-note'])
    // i-cat 不命中 apple，i-none 不命中
    expect(order).not.toContain('i-cat')
    expect(order).not.toContain('i-none')
  })

  it('按分类名命中', () => {
    const hits = searchItems('音频', items, categories, tags, itemTags)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((h) => h.matchedVia.startsWith('分类'))).toBe(true)
  })

  it('按备注命中', () => {
    const hits = searchItems('备用机', items, categories, tags, itemTags)
    expect(hits.map((h) => h.item.id)).toEqual(['i-contains'])
  })

  it('空查询返回空', () => {
    expect(searchItems('  ', items, categories, tags, itemTags)).toEqual([])
  })

  it('已删除物品不参与搜索', () => {
    const deleted = { ...item('i-del', 'apple 删除项'), deletedAt: '2026-01-02T00:00:00Z' }
    const hits = searchItems('删除项', [...items, deleted], categories, tags, itemTags)
    expect(hits).toEqual([])
  })
})

describe('找物关键词', () => {
  const buds = {
    ...item('i-tag', 'AirPods Pro ２', '白色，带充电盒'),
    containerPath: '书房/书桌/上层抽屉',
  }
  const find = (q: string) => searchItems(q, [buds], categories, tags, itemTags)

  it('全半角、大小写和型号中的空格不影响名称匹配', () => {
    for (const query of ['airpodspro2', 'ＡＩＲＰＯＤＳ　pro  2', 'Air Pods Pro2']) {
      expect(find(query)).toMatchObject([{ score: 100, matchedVia: '名称匹配' }])
    }
    expect(find('AirPods Pro')).toMatchObject([{ score: 80 }])
    expect(find('Pro 2')).toMatchObject([{ score: 60 }])
  })

  it('支持界面上的 # 标签和位置路径，保留原始显示文本', () => {
    expect(find('＃ａｐｐｌｅ')).toMatchObject([{ matchedVia: '标签 #Apple' }])
    expect(find('书桌／上层')).toMatchObject([{ matchedVia: '位置 书房/书桌/上层抽屉' }])
    expect(find('书房 抽屉')).toMatchObject([{ matchedVia: '位置 书房/书桌/上层抽屉' }])
    expect(find('带充电盒')).toMatchObject([{ matchedVia: '备注' }])
  })

  it('多个词可以分散在不同字段，必须全部命中同一件物品', () => {
    const hits = find('白色   数码 #Apple\n抽屉　PRO')
    expect(hits).toHaveLength(1)
    expect(hits[0].matchedVia).toContain('位置')
    expect(hits[0].matchedVia).toContain('备注')
    expect(hits[0].matchedVia).not.toContain('充电盒')
    expect(find('PRO 黑色')).toEqual([])
    expect(searchItems('耳机 键盘', items, categories, tags, itemTags)).toEqual([])
  })

  it('不返回容器或事件，也不索引与找物无关的内部字段', () => {
    const records: Item[] = [
      { ...buds, recordKind: 'container' },
      { ...buds, recordKind: 'calendarEvent' },
    ]
    expect(searchItems('AirPods', records, categories, tags, itemTags)).toEqual([])
    expect(find('preset-other')).toEqual([])
  })

  it('完整名称优先于拆词，相关度相同按创建时间从新到旧', () => {
    const other = { ...item('b', 'Pro 2 系列 AirPods'), createdAt: '2026-03-01' }
    const newer = { ...item('c', 'Pro 2 系列 AirPods'), createdAt: '2026-04-01' }
    const hits = searchItems('AirPods Pro 2', [other, buds, newer], categories, tags, itemTags)
    expect(hits.map(h => h.item.id)).toEqual(['i-tag', 'c', 'b'])
  })
})
