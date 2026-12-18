// Isolated Vite page. Use production UI components without loading a user database.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import ItemPanel, { useItemPanel } from '../../../../src/components/ItemPanel'
import ModalSheet from '../../../../src/components/ModalSheet'
import '../../../../src/index.css'

const root = createRoot(document.getElementById('fixture')!)
const frames = new Map<number, FrameRequestCallback>()
let nextId = 0
if (new URLSearchParams(location.search).has('controlled')) {
  window.requestAnimationFrame = fn => {
    frames.set(++nextId, fn)
    return nextId
  }
  window.cancelAnimationFrame = id => { frames.delete(id) }
}

const path = '/items/synthetic-a'
let exits = 0
const exited = () => { exits++ }
const close = () => render(false)
function DeferredContent() {
  const { entering } = useItemPanel(close, true)
  return entering ? <p role="status">正在载入合成物品</p> : <h1 data-content>{path}</h1>
}
function render(open: boolean, panel = false) {
  flushSync(() => root.render(
    <StrictMode>
      {panel
        ? <ItemPanel path={path} open={open} onExited={exited}><DeferredContent /></ItemPanel>
        : <ModalSheet open={open} label="合成选择器" onClose={close} onExited={exited} variant="picker">
            <p>合成内容</p>
          </ModalSheet>}
    </StrictMode>,
  ))
}
function snapshot() {
  return {
    pendingFrames: frames.size, exits, dialog: !!document.querySelector('dialog[open]'),
    loading: !!document.querySelector('[role=status]'), content: document.querySelector('[data-content]')?.textContent,
    overflow: document.body.style.overflow,
  }
}
Object.assign(window, { fixture: {
  render, snapshot,
  unmount: () => flushSync(() => root.render(null)),
  step() {
    const callbacks = [...frames.values()]
    frames.clear()
    flushSync(() => callbacks.forEach(fn => fn(performance.now())))
  },
} })
