import { useNavigate, useParams } from 'react-router'
import { categoryPath, collectSubtreeIds } from '../domain/categoryTree'
import { todayString } from '../domain/purchase'
import { useCategories, useItemTagLinks, useItems, usePresetAssetMap, useTags } from '../features/data/hooks'
import { categoryNameOf, tagNamesOf } from '../features/data/viewModels'
import PageHeader from '../components/PageHeader'
import ItemCard from '../components/ItemCard'
import EmptyState from '../components/EmptyState'

export default function CategoryDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const back = () => window.history.state?.idx > 0 ? navigate(-1) : navigate('/categories', { replace: true })
  const categories = useCategories()
  const items = useItems()
  const tags = useTags()
  const links = useItemTagLinks()
  const assetMap = usePresetAssetMap()
  // 卡片的持有天数 / 日均成本需要"今天"；已处置物品会在 domain 里冻结到处置日
  const today = todayString()

  const loading = !categories || !items || !tags || !links || !assetMap
  if (loading) return null

  const category = categories.find((c) => c.id === id)
  if (!category) {
    return (
      <div>
        <PageHeader title="分类" onBack={back} />
        <EmptyState title="分类不存在" subtitle="它可能已经被删除" />
      </div>
    )
  }

  const subtree = collectSubtreeIds(categories, category.id)
  const categoryItems = items.filter((i) => subtree.has(i.categoryId))

  return (
    <div>
      <PageHeader title={category.name} onBack={back} />
      <div className="animate-fade-rise px-4 pt-4 sm:px-7">
        <div className="flex items-center justify-between gap-3 text-secondary text-ink-secondary">
          {category.parentId && <span className="min-w-0 [overflow-wrap:anywhere]">{categoryPath(categories, category.parentId)}</span>}
          <p className="num shrink-0">{categoryItems.length} 件物品</p>
        </div>

        {categoryItems.length === 0 ? (
          <EmptyState title="这个分类还没有物品" createLabel="添加到此分类" />
        ) : (
          <div className={categoryItems.length === 1 ? 'mt-3' : 'mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4'}>
            {categoryItems.map((item) => (
              <ItemCard
                key={item.id}
                to={`/items/${item.id}`}
                name={item.name}
                iconUrl={assetMap.get(item.iconAssetId) ?? '/icons/items/other.webp'}
                horizontal={categoryItems.length === 1}
                categoryName={item.categoryId === category.id ? '' : categoryNameOf(categories, item.categoryId)}
                tagNames={tagNamesOf(item.id, links, tags)}
                item={item}
                today={today}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
