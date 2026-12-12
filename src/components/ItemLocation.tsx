/** 同一位置在预览、列表和详情中都保留完整路径与可读文本。 */
export default function ItemLocation({ value, former = false, className = '' }: { value: string; former?: boolean; className?: string }) {
  return (
    <span className={`item-location flex min-w-0 items-start gap-1 ${className}`}>
      <svg width="15" height="15" className="mt-[.16em] shrink-0" aria-hidden="true" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M20 10c0 5.2-8 12-8 12S4 15.2 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.7" />
      </svg>
      <span className="min-w-0 [overflow-wrap:anywhere]">{former && '原位置 · '}{value}</span>
    </span>
  )
}
