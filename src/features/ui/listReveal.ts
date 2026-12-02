import { useSyncExternalStore } from 'react'

let pending: string | null = null
const listeners = new Set<() => void>()

function update(id: string | null) {
  pending = id
  for (const notify of listeners) notify()
}

/** One handoff between the create form and its destination; also works if the list mounts later. */
export function requestListReveal(id: string) {
  update(id)
}

export function finishListReveal(id: string) {
  if (pending === id) update(null)
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}

export function useListReveal() {
  return useSyncExternalStore(subscribe, () => pending)
}
