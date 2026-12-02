import { matchPath } from 'react-router'

export const mainTabs = [
  { id: 'overview', to: '/', label: '概览', end: true },
  { id: 'items', to: '/items', label: '列表', end: false },
  { id: 'categories', to: '/categories', label: '分类', end: false },
  { id: 'search', to: '/search', label: '搜索', end: false },
] as const

export type MainTab = (typeof mainTabs)[number]['id']

export function selectedTab(pathname: string): MainTab | null {
  return mainTabs.find(tab => matchPath({ path: tab.to, end: tab.end }, pathname))?.id ?? null
}
