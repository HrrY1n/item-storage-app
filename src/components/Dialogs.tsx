import type { ReactNode } from 'react'
import ModalLayer from './ModalLayer'

/** 遮罩 + 入场，所有对话框共用。渲染到 body，避免被祖先的 overflow / transform 裁剪。 */
function Overlay({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  return <ModalLayer open label={label} onClose={onClose} fitKeyboard>
    <div className="absolute inset-0 z-40 flex items-center justify-center px-8 py-3">
      <div className="dialog-scrim confirm-scrim" onClick={onClose} />
      {children}
    </div>
  </ModalLayer>
}

const btnBase =
  'flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-pill px-2 py-2 text-center text-body font-medium transition-colors duration-150 ease-out-quint active:opacity-70'

interface ConfirmProps {
  open: boolean
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  /** 危险操作（删除/放弃）用红色主按钮 */
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** 确认对话框（放弃修改 / 删除确认等） */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmProps) {
  if (!open) return null
  return (
    <Overlay label={title} onClose={onCancel}>
      <div className="animate-pop-in relative max-h-full w-full max-w-[312px] overflow-y-auto rounded-sheet border border-line bg-surface-raised px-5 pb-5 pt-6 shadow-sheet">
        <h2 tabIndex={-1} data-modal-autofocus className="text-center text-section text-ink-primary outline-none">{title}</h2>
        {message && (
          <p className="mt-2.5 whitespace-pre-line text-center text-secondary leading-relaxed text-ink-tertiary">
            {message}
          </p>
        )}
        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className={`${btnBase} confirm-action`}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            data-danger={danger || undefined}
            className={`${btnBase} ${danger ? 'confirm-action' : 'bg-accent text-ink-inverse'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Overlay>
  )
}

/** 单按钮信息对话框（说明性内容，无需二选一决策） */
export function AlertDialog({
  open,
  title,
  message,
  confirmLabel = '知道了',
  onClose,
}: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  onClose: () => void
}) {
  if (!open) return null
  return (
    <Overlay label={title} onClose={onClose}>
      <div className="animate-pop-in relative max-h-full w-full max-w-[312px] overflow-y-auto rounded-sheet border border-line bg-surface-raised px-5 pb-5 pt-6 shadow-sheet">
        <h2 tabIndex={-1} data-modal-autofocus className="text-center text-section text-ink-primary outline-none">{title}</h2>
        <p className="mt-2.5 whitespace-pre-line text-center text-secondary leading-relaxed text-ink-tertiary">
          {message}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-5 flex min-h-11 w-full items-center justify-center rounded-pill bg-accent px-2 py-2 text-center text-secondary font-medium text-ink-inverse transition-opacity duration-150 ease-out-quint active:opacity-70"
        >
          {confirmLabel}
        </button>
      </div>
    </Overlay>
  )
}

/** 带标题与自定义内容的表单对话框（分类/标签编辑用） */
export function FormDialog({
  open,
  title,
  children,
  onClose,
}: {
  open: boolean
  title: string
  children: ReactNode
  onClose: () => void
}) {
  if (!open) return null
  return <ModalLayer open label={title} onClose={onClose} fitKeyboard>
    <div className="absolute inset-0 z-40 flex items-end justify-center sm:items-center">
      <div className="dialog-scrim" onClick={onClose} />
      <div className="animate-sheet-up relative max-h-[calc(100%-max(12px,env(safe-area-inset-top)))] w-full max-w-[380px] overflow-y-auto overscroll-contain rounded-t-sheet border border-line bg-surface-raised p-6 pb-[calc(24px+env(safe-area-inset-bottom))] shadow-sheet sm:rounded-sheet sm:pb-6">
        {/* 抓取把手：暗示这是一个可关闭的浮层 */}
        <div className="mx-auto mb-4 h-1 w-9 rounded-pill bg-line-strong" />
        <p className="mb-4 text-item text-ink-primary">{title}</p>
        {children}
      </div>
    </div>
  </ModalLayer>
}
