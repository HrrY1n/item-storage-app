import { useRef, useState } from 'react'
import { useUpdateGuard } from '../features/pwa/PwaUpdateContext'
import { syncFailureMessage } from '../features/sync/syncPolicy'
import { createSyncSpace, parsePairingCode, validateJoinPairingCode, type PairingPayload } from '../services/syncService'
import SegmentedControl from './SegmentedControl'

type Mode = 'join' | 'create'
type Notice = { message: string; invalidCode?: boolean; existing?: boolean }

interface Props {
  online: boolean
  busy: boolean
  blocked: boolean
  onBusy: (busy: boolean) => void
  onValidated: (pairing: { payload: PairingPayload; recordCount: number }) => void
  onCreated: (code: string) => Promise<void>
}

/** 切换入口只改变显示。校验恢复码后仍要由用户单独确认数据方向。 */
export default function SyncSetup({ online, busy, blocked, onBusy, onValidated, onCreated }: Props) {
  const [mode, setMode] = useState<Mode>('join')
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [unsavedCode, setUnsavedCode] = useState<string | null>(null)
  const locked = useRef(false)
  const disabled = blocked || busy
  const joining = mode === 'join'
  useUpdateGuard(!!code || !!unsavedCode, 'sync-setup')

  async function submit() {
    if (locked.current || disabled || !online) return
    locked.current = true
    onBusy(true)
    setNotice(null)
    try {
      if (joining) {
        const payload = parsePairingCode(code.trim())
        if (!payload) {
          setNotice({ message: '恢复码格式不正确，请完整复制后再粘贴。', invalidCode: true })
          return
        }
        const check = await validateJoinPairingCode(payload)
        if (!check.ok) {
          setNotice({ message: syncFailureMessage(check.reason, 'join'), invalidCode: check.reason === 'unauthorized' })
          return
        }
        onValidated({ payload, recordCount: check.recordCount })
        if (!unsavedCode) setCode('')
        return
      }

      const result = await createSyncSpace()
      if (result.ok) {
        await onCreated(result.code)
      } else if (result.kind === 'space-exists') {
        setMode('join')
        setNotice({ message: '云端空间已存在，请用原恢复码连接。', existing: true })
      } else if (result.kind === 'local-save') {
        // 仅在服务端已确认创建时展示。不要让用户再次创建，也不要自动提交连接。
        setMode('join')
        setUnsavedCode(result.code)
        setCode(result.code)
      } else {
        setNotice({ message: syncFailureMessage(result.kind, 'create') })
      }
    } catch {
      setNotice({ message: syncFailureMessage('unknown', mode) })
    } finally {
      locked.current = false
      onBusy(false)
    }
  }

  return (
    <div className="p-4">
      <div className="view-switch [&_button]:min-h-11 [&_button]:text-secondary">
        <SegmentedControl<Mode>
          ariaLabel="云端同步方式"
          value={mode}
          options={[
            { value: 'join', label: '恢复码连接', disabled },
            { value: 'create', label: '首次创建', disabled: disabled || !!unsavedCode },
          ]}
          onChange={next => {
            if (next === mode || locked.current) return
            setMode(next)
            setNotice(null)
          }}
        />
      </div>
      {unsavedCode ? (
        <>
          <p role="alert" className="mt-3 text-secondary text-danger">云端空间已创建，但本机未能保存连接。请先复制保存下方恢复码，再点「连接」。</p>
          <p className="mt-2 select-all break-all rounded-lg bg-surface-sunken p-3 text-secondary">{unsavedCode}</p>
        </>
      ) : notice?.existing ? (
        <div id="sync-notice" role="alert" className="mt-3 text-secondary leading-relaxed">
          <p className="font-medium text-ink-primary">{notice.message}</p>
          <p className="mt-1 text-ink-secondary">在原设备的设置中点「查看恢复码」。</p>
        </div>
      ) : (
        <p id="sync-help" className="my-3 text-secondary leading-relaxed text-ink-secondary">
          {joining
            ? '换机、重装或重新开启同步，请使用原恢复码。'
            : '仅限首次使用。创建后会上传本机记录并生成恢复码，请妥善保存。'}
        </p>
      )}
      {joining ? (
        <form autoComplete="off" onSubmit={event => { event.preventDefault(); void submit() }}
          className="mt-3 flex items-center gap-2">
          <div className="field-shell flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl bg-surface-sunken px-3">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-tertiary">
              <path d="M14 14a6 6 0 1 0-4-4l-8 8v4h4v-3h3v-3h3Z" />
              <circle cx="16.5" cy="7.5" r="1" />
            </svg>
            <input
              aria-label="恢复码"
              aria-invalid={notice?.invalidCode}
              aria-describedby={notice ? 'sync-notice' : unsavedCode ? undefined : 'sync-help'}
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go"
              disabled={disabled} value={code} placeholder="粘贴恢复码"
              onChange={event => { setCode(event.target.value); setNotice(null) }}
              className="min-h-11 w-full min-w-0 bg-transparent text-body text-ink-primary outline-none placeholder:text-ink-tertiary [-webkit-text-security:disc]"
            />
          </div>
          <button type="submit" disabled={disabled || !online || !code.trim()}
            className="min-h-11 shrink-0 rounded-xl bg-accent px-4 text-item text-ink-inverse transition-colors active:opacity-75 disabled:bg-accent-soft disabled:text-ink-tertiary">
            {busy ? '验证中…' : '连接'}
          </button>
        </form>
      ) : (
        <button type="button" disabled={disabled || !online} onClick={() => void submit()}
          className="min-h-11 w-full rounded-xl bg-accent text-item text-ink-inverse transition-opacity active:opacity-75 disabled:opacity-50">
          {busy ? '正在创建…' : '创建并同步'}
        </button>
      )}
      {!online && <p role="status" className="mt-3 text-secondary text-ink-secondary">当前离线，联网后即可{joining ? '验证恢复码' : '创建空间'}。</p>}
      {notice && !notice.existing && <p id="sync-notice" role="alert" className="mt-3 text-secondary text-danger">{notice.message}</p>}
    </div>
  )
}
