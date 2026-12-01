import { organizerRepository } from '../../db/repositories/organizerRepository'
import { createContext, useContext, useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { itemRepository } from '../../db/repositories/itemRepository'
import { categoryRepository } from '../../db/repositories/categoryRepository'
import { tagRepository } from '../../db/repositories/tagRepository'
import { assetRepository } from '../../db/repositories/assetRepository'
import type { Asset, Category, Item, ItemTag, Tag } from '../../domain/types'

/**
 * 数据 hooks：Page → hooks → repository → Dexie。
 * useLiveQuery 在相关表变化时自动重新查询，无需手动刷新。
 */

export function useItems(): Item[] | undefined {
  return useLiveQuery(() => itemRepository.listActive(), [])
}

export function useItem(id: string | undefined): Item | null | undefined {
  return useLiveQuery(async () => id ? (await itemRepository.getActive(id)) ?? null : null, [id])
}

export function useContainerPaths(): string[] | undefined {
  return useLiveQuery(() => organizerRepository.containerPaths(), [])
}

export function useCalendarEvents(): Item[] | undefined {
  return useLiveQuery(() => organizerRepository.events(), [])
}

export function useCategories(): Category[] | undefined {
  return useLiveQuery(() => categoryRepository.listActive(), [])
}

export function useTags(): Tag[] | undefined {
  return useLiveQuery(() => tagRepository.list(), [])
}

export function useItemTagLinks(): ItemTag[] | undefined {
  return useLiveQuery(() => tagRepository.listItemTagLinks(), [])
}

export function usePresetAssets(): Asset[] | undefined {
  return useLiveQuery(() => assetRepository.listPresets(), [])
}

/** assetId → 展示 URL 的 Map（给卡片/详情解析图标用） */
export const AssetUrlContext = createContext<Map<string, string> | undefined>(undefined)

export function usePresetAssetMap(): Map<string, string> | undefined {
  return useContext(AssetUrlContext)
}

/** Share one set of object URLs between the background list and its open item panel. */
export function useLibraryAssetUrls(): Map<string, string> | undefined {
  const assets = useLiveQuery(() => assetRepository.listForDisplay(), [])
  const [urls, setUrls] = useState<Map<string, string>>()
  useEffect(() => {
    if (!assets) return
    const map = new Map(assets.map(asset => [asset.id, assetRepository.iconUrl(asset)]))
    setUrls(map)
    return () => { for (const url of map.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url) }
  }, [assets])
  return urls
}
