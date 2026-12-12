interface Props {
  /** 标签显示名（不含 # 前缀） */
  name: string
  size?: 'sm' | 'md'
  selected?: boolean
  onClick?: () => void
}

export default function TagChip({ name, size = 'md', selected, onClick }: Props) {
  const base =
    size === 'sm'
      ? 'rounded-md border-line-inner px-1.5 py-[3px] text-[11px] leading-tight text-ink-tertiary'
      : 'inline-flex min-h-[36px] items-center rounded-control border-line px-3.5 py-1 text-caption leading-tight text-ink-secondary'
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selected}
        className="choice-chip choice-tick tag-option min-h-11 max-w-full rounded-control py-2 text-secondary"
      >
        #{name}
      </button>
    )
  }
  return <span className={`${base} max-w-full [overflow-wrap:anywhere] border bg-surface`}>#{name}</span>
}
