import { useNavigate } from 'react-router'

/** 手机上日历和设置从概览进入。直达时没有应用内上一页，替换当前地址。 */
export default function OverviewBackButton() {
  const navigate = useNavigate()

  return (
    <button
      type="button"
      aria-label="返回概览"
      className="chrome flex min-h-11 shrink-0 items-center gap-0.5 rounded-pill border border-line pl-2 pr-3 text-secondary text-ink-primary shadow-card active:opacity-60 lg:hidden"
      onClick={() => {
        if (window.history.state?.idx > 0) void navigate(-1)
        else void navigate('/', { replace: true })
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m15 5-7 7 7 7" />
      </svg>
      概览
    </button>
  )
}
