import type { InputHTMLAttributes } from 'react'

/** 由外层 label 提供整行或 44px 的点按范围，焦点、空格键和选中状态交给原生复选框。 */
export default function SelectionCheck(props: Pick<InputHTMLAttributes<HTMLInputElement>, 'checked' | 'disabled' | 'onChange' | 'aria-label'>) {
  return <span className="selection-check relative inline-grid shrink-0 place-items-center">
    <input type="checkbox" {...props} />
    <svg aria-hidden="true" className="pointer-events-none absolute" width="14" height="14" viewBox="0 0 16 16"
      fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3 8 3.3 3.3L13 4.5" />
    </svg>
  </span>
}
