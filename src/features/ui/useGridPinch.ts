import { useLayoutEffect, useRef, type PointerEvent } from 'react'
import type { GridDensity } from './listSessionState'

const DENSITIES: GridDensity[] = ['large', 'compact', 'icons']

/** A small dead zone keeps hand tremor from toggling layouts at a boundary. */
export function pinchDensity(current: GridDensity, scale: number): GridDensity {
  if (!Number.isFinite(scale) || scale <= 0) return current
  const steps = scale < 0.58 ? 2 : scale < 0.82 ? 1 : scale > 1.72 ? -2 : scale > 1.22 ? -1 : 0
  return DENSITIES[Math.max(0, Math.min(DENSITIES.length - 1, DENSITIES.indexOf(current) + steps))]
}

type Point = { x: number; y: number }
type ScrollAnchor = { id: string; fraction: number; y: number }

export function useGridPinch(density: GridDensity, onChange: (next: GridDensity) => void) {
  const region = useRef<HTMLDivElement>(null)
  const points = useRef(new Map<number, Point>())
  const gesture = useRef<{ distance: number; density: GridDensity } | null>(null)
  const anchor = useRef<ScrollAnchor | null>(null)
  const suppressClick = useRef(false)

  // The two fingers may be over cards which are reparented at the next column count.
  // Capture both on the stable region so their move/end events survive that reflow.
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch') {
      suppressClick.current = false
      return
    }
    if (points.current.size >= 2) return
    if (points.current.size === 0) suppressClick.current = false
    points.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (points.current.size !== 2) return
    const [a, b] = [...points.current.values()]
    gesture.current = { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), density }
    suppressClick.current = true
    for (const id of points.current.keys()) event.currentTarget.setPointerCapture(id)
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!points.current.has(event.pointerId)) return
    points.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const pinch = gesture.current
    if (!pinch || points.current.size !== 2) return
    const [a, b] = [...points.current.values()]
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    const next = pinchDensity(pinch.density, distance / pinch.distance)
    if (next === pinch.density) return

    const x = (a.x + b.x) / 2
    const y = (a.y + b.y) / 2
    const card = [document.elementFromPoint(x, y), document.elementFromPoint(a.x, a.y), document.elementFromPoint(b.x, b.y)]
      .map(element => element?.closest<HTMLElement>('[data-layout-id]'))
      .find(element => element && region.current?.contains(element))
    if (card?.dataset.layoutId) {
      const rect = card.getBoundingClientRect()
      anchor.current = { id: card.dataset.layoutId, y, fraction: Math.min(1, Math.max(0, (y - rect.top) / Math.max(1, rect.height))) }
    }
    gesture.current = { distance, density: next }
    onChange(next)
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (points.current.delete(event.pointerId)) gesture.current = null
  }

  useLayoutEffect(() => {
    const point = anchor.current
    anchor.current = null
    if (!point || window.scrollY === 0) return
    const card = region.current?.querySelector<HTMLElement>(`[data-layout-id="${CSS.escape(point.id)}"]`)
    if (!card) return
    const rect = card.getBoundingClientRect()
    window.scrollBy({ top: rect.top + rect.height * point.fraction - point.y, behavior: 'instant' })
  }, [density])

  return {
    ref: region,
    onPointerDown: pointerDown,
    onPointerMove: pointerMove,
    onPointerUp: pointerEnd,
    onPointerCancel: pointerEnd,
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      // Transferring implicit capture from a child to this region also emits a lost event.
      if (event.target === event.currentTarget) pointerEnd(event)
    },
    onClickCapture(event: React.MouseEvent) {
      if (event.detail > 0 && suppressClick.current) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
  }
}
