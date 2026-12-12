interface Props {
  label: string
  value: number
  onChange: (value: number) => void
}

export default function WishRating({ label, value, onChange }: Props) {
  return <div>
    <div className="flex justify-between text-caption text-ink-secondary">
      <span>{label}</span>
      <output className="num" aria-live="polite">{value}/5</output>
    </div>
    <div role="group" aria-label={label} className="wish-rating mt-1">
      {[1, 2, 3, 4, 5].map(score => (
        <button key={score} type="button" aria-label={`${label} ${score} 分`} aria-pressed={score === value}
          data-filled={score <= value} onClick={() => onChange(score === value ? 0 : score)}>
          <svg width="25" height="25" viewBox="0 0 24 24" fill={score <= value ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.65" aria-hidden="true">
            <path d="M12 21S2.5 15.3 2.5 8.5a5 5 0 0 1 9.5-2 5 5 0 0 1 9.5 2C21.5 15.3 12 21 12 21Z"/>
          </svg>
        </button>
      ))}
    </div>
  </div>
}
