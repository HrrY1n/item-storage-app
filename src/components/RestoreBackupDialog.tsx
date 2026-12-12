import { useRef } from 'react'
import type { BackupSummary } from '../domain/backup'
import ModalLayer from './ModalLayer'

interface Props {
  summary: BackupSummary
  missingImageCount: number
  paired: boolean
  pendingCount: number
  deleteCount: number
  restoring: boolean
  onConfirm: () => void
  onCancel: () => void
}

const title = '恢复后将替换当前数据'

function formatExportedAt(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '备份时间未知'
  return `备份于 ${d.toLocaleString('zh-CN', { hour12: false })}`
}

export default function RestoreBackupDialog({
  summary, missingImageCount, paired, pendingCount, deleteCount, restoring, onConfirm, onCancel,
}: Props) {
  // 每次预览独立挂载。先同步锁定决定，避免 React 提交禁用状态前再次确认或取消。
  const decided = useRef(false)
  function decide(action: () => void) {
    if (decided.current) return
    decided.current = true
    action()
  }
  const cancel = () => decide(onCancel)

  return (
    <ModalLayer open label={title} onClose={cancel}>
      <div className="fixed inset-0 flex items-center justify-center pt-[max(12px,env(safe-area-inset-top))] pr-[max(16px,env(safe-area-inset-right))] pb-[max(12px,env(safe-area-inset-bottom))] pl-[max(16px,env(safe-area-inset-left))]">
        <div className="dialog-scrim" onClick={cancel} />
        <div className="animate-pop-in relative flex max-h-full w-full max-w-[380px] flex-col overflow-hidden rounded-sheet border border-line bg-surface-raised shadow-sheet [@media(max-height:420px)]:max-w-[480px]">
          <section tabIndex={0} aria-label="备份内容与恢复影响"
            className="min-h-0 overflow-y-auto overscroll-contain p-5 text-secondary leading-relaxed text-ink-secondary focus-visible:outline-offset-[-3px] [@media(max-height:420px)]:py-3">
            <h2 className="text-section text-ink-primary">{title}</h2>
            <p className="mt-1">{formatExportedAt(summary.exportedAt)}</p>
            <div className="num mt-3 flex flex-wrap justify-between gap-2 rounded-control bg-surface-sunken px-3 py-2.5 font-medium text-ink-primary">
              <span>物品 {summary.itemCount}</span>
              <span>分类 {summary.categoryCount}</span>
              <span>标签 {summary.tagCount}</span>
            </div>
            {missingImageCount > 0 && (
              <p className="mt-3 font-medium text-danger">备份中有 {missingImageCount} 张图片缺失，其他记录仍可恢复。</p>
            )}
            <p className="mt-3">备份将替换本机数据，关闭同步并清空待同步队列。</p>
            <p className="num mt-2 font-medium text-ink-primary">
              {paired ? '待同步' : '本地队列'} {pendingCount} 条，其中删除指令 {deleteCount} 条
            </p>
            {deleteCount > 0 && (
              <p className="mt-1 text-danger">ZIP 不保存删除指令。恢复后这些指令会丢失，重新同步时旧标签可能再次出现。</p>
            )}
            <p className="mt-2 text-ink-primary">{paired
              ? <>{pendingCount > 0 && '未上传的改动会丢失，请先取消并完成同步。'}恢复前请保存恢复码。</>
              : '本机未配对。仅保存在本机、未包含在备份中的数据将丢失。'}</p>
          </section>
          <div className="flex shrink-0 gap-3 border-t border-line-inner p-4 [@media(max-height:420px)]:py-2">
            <button type="button" data-modal-autofocus disabled={restoring} onClick={cancel}
              className="min-h-11 min-w-0 flex-1 rounded-control bg-surface-sunken px-2 text-body text-ink-primary active:opacity-70 disabled:opacity-50">取消</button>
            <button type="button" disabled={restoring} onClick={() => decide(onConfirm)}
              className="min-h-11 min-w-0 flex-1 rounded-control bg-danger px-2 text-body font-medium text-ink-inverse active:opacity-70 disabled:opacity-60">
              <span aria-live="polite">{restoring ? '正在恢复…' : missingImageCount || deleteCount ? '仍要恢复' : '恢复'}</span>
            </button>
          </div>
        </div>
      </div>
    </ModalLayer>
  )
}
