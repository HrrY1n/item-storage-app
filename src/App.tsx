import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createBrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useNavigationType, type Location } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { itemPanelBackground } from './features/ui/itemPanelRouting'
import { trackFocusFeedback } from './features/ui/focusFeedback'
import { AssetUrlContext, useLibraryAssetUrls } from './features/data/hooks'
import { initializeLocalData } from './db/initialize'
import { requestPersistentStorage } from './services/pwa'
import { playItemHaptic } from './services/itemMedia'
import BottomNav from './components/BottomNav'
import UpdateBanner from './components/UpdateBanner'
import { PwaUpdateProvider } from './features/pwa/PwaUpdateContext'
import { SyncProvider } from './features/sync/SyncContext'
import HomePage from './pages/HomePage'
import ItemsListPage from './pages/ItemsListPage'
import CalendarPage from './pages/CalendarPage'
import CategoriesPage from './pages/CategoriesPage'
import CategoryDetailPage from './pages/CategoryDetailPage'
import SearchPage from './pages/SearchPage'
import ItemFormPage from './pages/ItemFormPage'
import ItemDetailPage from './pages/ItemDetailPage'
import SettingsPage from './pages/SettingsPage'
import CategoryManagePage from './pages/CategoryManagePage'
import TagManagePage from './pages/TagManagePage'
import IconLibraryPage from './pages/IconLibraryPage'
import ItemPanel from './components/ItemPanel'
import { tabMotionDirection } from './features/ui/navigationMotion'
import { useNativeTabBar } from './features/ui/useNativeTabBar'
import { dismissUpdateTransition, finishUpdateTransition } from './services/pwaUpdateTransition'
import { useToast } from './components/Toast'

/**
 * 路由切换时回到顶部。
 *
 * 不变量：Layout 子树的 useLocation() 返回的是「背景路由」（面板打开时是
 * /items 这类底层页面路径，对象引用每次渲染都变但 pathname 不变），因此
 * 面板开合（列表⇄详情/编辑）不会触发这里的 effect，底层列表的滚动位置
 * 得以保留——不要把依赖改成会随面板过渡变化的东西，也不要在这里加
 * 面板判断（面板内部的滚动由 ItemPanel 自己管理）。
 */
function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

/** 新增/编辑物品属于临时任务流：隐藏底部导航，避免填写中途误触 Tab 离开 */
function isFormRoute(pathname: string): boolean {
  return pathname === '/items/new' || /^\/items\/[^/]+\/edit$/.test(pathname)
}

function Layout({ nativeTabBar }: { nativeTabBar: boolean }) {
  const { pathname } = useLocation()
  const route = useRef({ path: pathname, direction: 'none' })
  if (route.current.path !== pathname) route.current = { path: pathname, direction: tabMotionDirection(route.current.path, pathname) }
  const showBottomNav = !isFormRoute(pathname)

  const widePage = ['/', '/items', '/categories'].includes(pathname)
    || pathname.startsWith('/categories/')
    || /^\/items\/[^/]+$/.test(pathname)

  return (
    <div className={`app-shell ${showBottomNav ? '' : 'app-shell-focus'}`}>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-5 focus:top-5 focus:z-[70] focus:rounded-control focus:bg-surface focus:px-4 focus:py-3 focus:text-secondary">跳转到内容</a>
      {/* 极细颗粒层：为平面底色增加物质感（不拦截交互）。
          混合模式与透明度由主题变量决定：浅色 multiply，深色 screen。 */}
      <div className="grain pointer-events-none absolute inset-0 z-0" aria-hidden />
      <ScrollToTop />
      <main
        id="main-content"
        tabIndex={-1}
        className={`app-main relative ${widePage ? '' : 'app-main-reading'} ${
          showBottomNav ? 'pb-[calc(84px+env(safe-area-inset-bottom))]' : 'pb-6'
        }`}
      >
        <div key={pathname} className="route-content" data-direction={route.current.direction}><Outlet /></div>
      </main>
      {showBottomNav && !nativeTabBar && <BottomNav />}
      {/* 编辑期间提示等待；安全状态下交给跨页面的更新过渡。 */}
      <UpdateBanner />
    </div>
  )
}

/** 启动闸：先完成首次 seed 与预置图标同步，再渲染应用 */
function Boot() {
  const location = useLocation()
  const navigationType = useNavigationType()
  const previousKey = useRef(location.key)
  useEffect(() => {
    // 读取真实路由提交，背景面板的 Routes 有自己独立的 location。
    if (navigationType === 'PUSH' && location.state?.tabPressFrom === previousKey.current && location.key !== previousKey.current) {
      playItemHaptic('selection')
    }
    previousKey.current = location.key
  }, [location, navigationType])
  const background = itemPanelBackground(location)
  const [exitingPanel, setExitingPanel] = useState<Location>()
  const panelLocation = background ? location : exitingPanel
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const nativeTabBar = useNativeTabBar(ready && !failed, Boolean(panelLocation))
  const assetUrls = useLibraryAssetUrls()
  const { toast, show } = useToast()

  useEffect(() => {
    if (failed) dismissUpdateTransition()
    else if (ready) return finishUpdateTransition(() => show('已更新到最新版本', 2400))
  }, [failed, ready, show])

  useLayoutEffect(() => {
    if (background && ready) setExitingPanel(location)
  }, [background, location, ready])

  useEffect(() => {
    // 尽力申请持久化存储；不支持或被拒绝都静默跳过，绝不阻塞启动
    void requestPersistentStorage()
    initializeLocalData()
      .then(() => setReady(true))
      .catch(() => setFailed(true))
  }, [])

  if (failed) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-8 text-center">
        <p className="text-secondary text-ink-secondary">本地数据库初始化失败，请刷新重试。</p>
      </div>
    )
  }
  if (!ready) return null

  return (
    <AssetUrlContext.Provider value={assetUrls}>
    {toast}
    <Routes location={background ?? location}>
      <Route element={<Layout nativeTabBar={nativeTabBar} />}>
        <Route index element={<HomePage covered={!!background} />} />
        <Route path="items" element={<ItemsListPage />} />
        <Route path="containers" element={<Navigate to="/categories" replace />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="categories" element={<CategoriesPage />} />
        <Route path="categories/:id" element={<CategoryDetailPage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="items/new" element={<ItemFormPage />} />
        <Route path="items/:id" element={<ItemDetailPage />} />
        <Route path="items/:id/edit" element={<ItemDetailPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="settings/categories" element={<CategoryManagePage />} />
        <Route path="settings/tags" element={<TagManagePage />} />
        <Route path="settings/icons" element={<IconLibraryPage />} />
        <Route path="*" element={<HomePage covered={!!background} />} />
      </Route>
    </Routes>
    {panelLocation && <ItemPanel path={panelLocation.pathname} open={!!background} onExited={() => setExitingPanel(undefined)}>
      <Routes location={panelLocation}>
        <Route path="items/new" element={<ItemFormPage />} />
        <Route path="items/:id" element={<ItemDetailPage />} />
        <Route path="items/:id/edit" element={<ItemDetailPage />} />
      </Routes>
    </ItemPanel>}
    </AssetUrlContext.Provider>
  )
}

// 现有页面/面板路由保持不变；data router 提供统一的历史导航拦截。
const router = createBrowserRouter([{
  path: '*',
  element: (
    <PwaUpdateProvider>
      {/* 同步引擎在 provider 内部惰性获取；未启用同步时
          所有同步调用都会直接空转，不发任何网络请求。 */}
      <SyncProvider>
        <Boot />
      </SyncProvider>
    </PwaUpdateProvider>
  ),
}])

export default function App() {
  useEffect(trackFocusFeedback, [])
  return <RouterProvider router={router} />
}
