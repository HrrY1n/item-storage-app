import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

/** 只为一次明确的 UI 变更测量可视条目；不在滚动或高度动画的每帧强制测量。 */
export function useLayoutMotion(key: string) {
  const ref = useRef<HTMLDivElement>(null)
  const before = useRef<Map<string, DOMRect> | null>(null)
  const animations = useRef(new Set<Animation>())
  // 卡片可能是容器的直接子元素（列表视图），也可能嵌在瀑布流的列容器里（网格视图）：
  // 统一按 data-layout-id 在整个容器内查找，两种布局共用同一条 FLIP 路径。
  const nodes = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-layout-id]') ?? [])
  const cancel = useCallback(() => {
    for (const animation of animations.current) animation.cancel()
    animations.current.clear()
  }, [])
  const capture = useCallback(() => {
    const positions = new Map<string, DOMRect>()
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const node of nodes()) {
        const id = node.dataset.layoutId ?? node.dataset.itemCard
        const rect = node.getBoundingClientRect()
        if (id && rect.bottom > 0 && rect.top < innerHeight) positions.set(id, rect)
      }
    }
    before.current = positions
    cancel()
  }, [cancel])
  useLayoutEffect(() => {
    const positions = before.current
    before.current = null
    if (!positions?.size || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // 先读完可视条目，再统一启动动画，避免每次写 transform 后又测量下一个节点。
    const moves = []
    for (const node of nodes()) {
      const old = positions.get(node.dataset.layoutId ?? node.dataset.itemCard ?? '')
      if (!old || !node.animate) continue
      const rect = node.getBoundingClientRect()
      if (rect.bottom <= 0 || rect.top >= innerHeight) continue
      // 换视图时整行不能从原第二列飞入。等宽重排只保留起点方向，避免长距离交叉。
      const resized = Math.abs(old.width - rect.width) >= 1
      const dx = resized ? 0 : old.left - rect.left
      const dy = resized ? 4 : old.top - rect.top
      const distance = Math.hypot(dx, dy)
      if (distance < 1) continue
      const scale = Math.min(1, 6 / distance)
      moves.push({ node, x: dx * scale, y: dy * scale })
    }
    for (const { node, x, y } of moves) {
      const animation = node.animate([{ transform: `translate(${x}px, ${y}px)`, opacity: 0.84 }, { transform: 'none', opacity: 1 }], {
        duration: 180, easing: 'cubic-bezier(0.22, 0.8, 0.3, 1)',
      })
      animations.current.add(animation)
      animation.onfinish = animation.oncancel = () => { animations.current.delete(animation) }
    }
  }, [key])
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const change = () => { if (reduced.matches) { before.current = null; cancel() } }
    reduced.addEventListener('change', change)
    return () => { reduced.removeEventListener('change', change); cancel() }
  }, [cancel])
  return { ref, capture }
}
