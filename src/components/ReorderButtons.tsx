import { useLayoutEffect, useRef } from 'react'

export default function ReorderButtons({ name, index, count, onMove }: {
  name: string
  index: number
  count: number
  onMove: (direction: 'up' | 'down') => void
}) {
  const keyboardTarget = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    // 同一行移动后可能丢失焦点。到达头尾时让键盘仍能沿反方向移回。
    const button = keyboardTarget.current
    keyboardTarget.current = null
    if (!button || (document.activeElement !== document.body && document.activeElement !== button)) return
    const next = button.disabled ? button.parentElement?.querySelector<HTMLButtonElement>('button:enabled') : button
    next?.focus()
  }, [index])

  return <div className="flex shrink-0">
    {(['up', 'down'] as const).map(direction => {
      const up = direction === 'up'
      return <button key={direction} type="button" aria-label={name + (up ? '上移' : '下移')}
        disabled={up ? index === 0 : index === count - 1}
        className="press-icon grid h-[44px] w-[44px] place-items-center text-ink-secondary disabled:opacity-30 press:text-ink-primary"
        onClick={event => {
          keyboardTarget.current = event.detail === 0 ? event.currentTarget : null
          onMove(direction)
        }}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d={up ? 'M12 20V4m-7 7 7-7 7 7' : 'M12 4v16m-7-7 7 7 7-7'} />
        </svg>
      </button>
    })}
  </div>
}
