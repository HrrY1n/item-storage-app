import { useLayoutEffect, useRef, useState } from 'react'
import ModalLayer from './ModalLayer'

type Direction = 'cloud' | 'local'

interface Props {
  recordCount: number
  error?: string
  onCancel: () => void
  onChoose: (direction: Direction) => Promise<boolean>
}

const title = '选择同步方式'
const action = 'min-h-11 w-full rounded-control px-2 py-2 text-secondary font-semibold active:opacity-70 disabled:opacity-50 focus-visible:outline-offset-[-3px]'

export default function JoinSyncDialog({ recordCount, error, onCancel, onChoose }: Props) {
  // React 更新按钮前就锁住所有入口。只有尚未完成配对时才能再次选择。
  const decided = useRef(false)
  const content = useRef<HTMLElement>(null)
  const [working, setWorking] = useState<Direction | null>(null)
  const busy = working !== null
  useLayoutEffect(() => {
    // 按钮禁用后焦点不能掉到弹窗外，否则 Escape 可能绕过 ModalLayer。
    if (busy) content.current?.focus({ preventScroll: true })
  }, [busy])
  function cancel() {
    if (decided.current) return
    decided.current = true
    onCancel()
  }
  async function choose(direction: Direction) {
    if (decided.current || (direction === 'cloud' && recordCount === 0)) return
    decided.current = true
    setWorking(direction)
    if (!await onChoose(direction)) {
      decided.current = false
      setWorking(null)
    }
  }

  return (
    <ModalLayer open label={title} onClose={cancel}>
      <div className="fixed inset-0 flex items-center justify-center pt-[max(12px,env(safe-area-inset-top))] pr-[max(16px,env(safe-area-inset-right))] pb-[max(12px,env(safe-area-inset-bottom))] pl-[max(16px,env(safe-area-inset-left))]">
        <div className="dialog-scrim" onClick={cancel} />
        <div className="animate-pop-in relative flex max-h-full w-full max-w-[380px] flex-col overflow-hidden rounded-sheet border border-line bg-surface-raised shadow-sheet [@media(max-height:420px)]:max-w-[480px]">
          <section ref={content} tabIndex={0} aria-label="同步方向与影响"
            className="min-h-0 overflow-y-auto overscroll-contain p-5 text-secondary leading-relaxed text-ink-secondary focus-visible:outline-offset-[-3px] [@media(max-height:420px)]:py-3">
            <h2 className="text-section text-ink-primary">{title}</h2>
            <p className="mt-1 font-medium text-ink-primary">云端有 {recordCount} 条记录</p>
            <p className="mt-1">照片和贴纸文件只保存在本机，云端仅同步引用。换机请另存 ZIP 备份。</p>
            <div className="mt-4 border-t border-line-inner pt-3">
              <p id="cloud-join-hint" className="mb-2">{recordCount === 0
                ? '云端暂无记录，无法恢复。本机数据会保留。'
                : '先清空本机物品、事件、分类、标签及待同步改动，再下载云端数据。'}</p>
              <button type="button" aria-describedby="cloud-join-hint" disabled={busy || recordCount === 0}
                onClick={() => void choose('cloud')} className={action + ' bg-danger-soft text-danger'}>
                使用云端数据恢复此设备
              </button>
            </div>
            <div className="mt-4 border-t border-line-inner pt-3">
              <p id="local-join-hint" className="mb-2">上传本机记录和待同步的删除指令。云端独有的记录会同步到本机。</p>
              <button type="button" aria-describedby="local-join-hint" disabled={busy}
                onClick={() => void choose('local')} className={action + ' bg-accent-soft text-accent'}>
                以本机数据为准
              </button>
            </div>
          </section>
          <div className="shrink-0 border-t border-line-inner p-4 [@media(max-height:420px)]:py-2">
            {error && !busy && <p role="alert" className="mb-2 text-secondary text-danger">{error}</p>}
            <button type="button" data-modal-autofocus disabled={busy} onClick={cancel}
              className={action + ' bg-surface-sunken text-ink-primary'}>
              <span aria-live="polite">{busy ? '正在连接…' : '取消'}</span>
            </button>
          </div>
        </div>
      </div>
    </ModalLayer>
  )
}
