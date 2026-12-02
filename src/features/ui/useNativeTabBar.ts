import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useTheme } from '../../theme/ThemeProvider'
import type { ResolvedTheme } from '../../theme/theme'
import { mainTabs, selectedTab, type MainTab } from './mainTabs'

interface TabBarState {
  visible: boolean
  selected: MainTab | null
  theme?: ResolvedTheme
}

const plugin = registerPlugin<{
  setState(state: TabBarState): Promise<{ supported: boolean }>
  addListener(event: 'action', callback: (event: { id: string }) => void): Promise<PluginListenerHandle>
}>('ItemTabBar')

const hidden: TabBarState = { visible: false, selected: null }
const narrowWidth = '(max-width: 1023px)'

// 上一轮挂载的调用可能尚未返回。按顺序写入，确保最后一次路由状态生效。
let lastWrite: Promise<unknown> = Promise.resolve()
function writeState(state: TabBarState, current = () => true) {
  const result = lastWrite.then(() => current() ? plugin.setState(state) : undefined)
  lastWrite = result.catch(() => undefined)
  return result
}

function presentation() {
  if (!window.matchMedia(narrowWidth).matches) return 'desktop'
  const viewport = window.visualViewport
  const keyboard = viewport && viewport.scale === 1 && window.innerHeight - viewport.height > 100
  if (document.hidden || keyboard || document.querySelector('body > dialog[open]')) return 'obscured'
  return 'shown'
}

function observePresentation(update: () => void) {
  const media = window.matchMedia(narrowWidth)
  const viewport = window.visualViewport
  // ModalLayer 挂在 body 下，退场动效结束后才移除。
  const observer = new MutationObserver(update)
  observer.observe(document.body, { childList: true })
  document.addEventListener('toggle', update, true)
  document.addEventListener('visibilitychange', update)
  media.addEventListener('change', update)
  viewport?.addEventListener('resize', update)
  return () => {
    observer.disconnect()
    document.removeEventListener('toggle', update, true)
    document.removeEventListener('visibilitychange', update)
    media.removeEventListener('change', update)
    viewport?.removeEventListener('resize', update)
  }
}
const noSubscription = () => () => {}
const desktop = () => 'desktop' as const

export function useNativeTabBar(ready: boolean, panelOpen: boolean): boolean {
  const location = useLocation()
  const navigate = useNavigate()
  const { resolved: theme } = useTheme()
  const [connected, setConnected] = useState(false)
  const enabled = ready && Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('ItemTabBar')
  const surface = useSyncExternalStore(connected ? observePresentation : noSubscription, connected ? presentation : desktop, desktop)
  const selected = selectedTab(location.pathname)
  const itemPage = /^\/items\/[^/]+(?:\/edit)?\/?$/.test(location.pathname)
  const visible = connected && surface === 'shown' && !panelOpen && !itemPage
  const action = useRef((_id: string) => {})

  useLayoutEffect(() => {
    action.current = id => {
      if (!visible || presentation() !== 'shown') return
      if (id === 'add') {
        void navigate('/items/new', { state: { itemBackground: location } })
        return
      }
      const tab = mainTabs.find(tab => tab.id === id)
      if (!tab || (location.pathname === tab.to && !location.search && !location.hash)) return
      void navigate(tab.to, { state: selected === id ? undefined : { tabPressFrom: location.key } })
    }
  }, [location, navigate, selected, visible])

  useEffect(() => {
    if (!enabled) return
    let alive = true
    let handle: PluginListenerHandle | undefined
    async function connect() {
      const listener = await plugin.addListener('action', event => { if (alive) action.current(event.id) })
      if (!alive) { await listener.remove(); return }
      handle = listener
      // 先确认当前安装包支持该控件，再交出网页底栏的导航入口。
      const reply = await writeState(hidden, () => alive)
      if (alive && reply?.supported) setConnected(true)
    }
    void connect().catch(() => { if (alive) setConnected(false) })
    return () => {
      alive = false
      void handle?.remove().catch(() => {})
      void writeState(hidden).catch(() => {})
    }
  }, [enabled])

  useLayoutEffect(() => {
    if (!connected) return
    let current = true
    const fallback = () => {
      if (!current) return
      setConnected(false)
      void writeState(hidden).catch(() => {})
    }
    void writeState({ visible, selected, theme }, () => current)
      .then(reply => { if (reply && !reply.supported) fallback() }, fallback)
    return () => { current = false }
  }, [connected, visible, selected, theme])

  return connected && surface !== 'desktop'
}
