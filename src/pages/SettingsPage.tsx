import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import ConfirmDialog, { AlertDialog } from '../components/Dialogs'
import JoinSyncDialog from '../components/JoinSyncDialog'
import SyncSetup from '../components/SyncSetup'
import OverviewBackButton from '../components/OverviewBackButton'
import RestoreBackupDialog from '../components/RestoreBackupDialog'
import SegmentedControl from '../components/SegmentedControl'
import { useTheme } from '../theme/ThemeProvider'
import { useToast } from '../components/Toast'
import { APP_NAME, APP_VERSION } from '../appInfo'
import { PRESET_ICONS } from '../data/icons'
import { isStandalone } from '../services/pwa'
import { isIosApp } from '../services/apiClient'
import { usePwaUpdate, useUpdateGuard } from '../features/pwa/PwaUpdateContext'
import { useSync } from '../features/sync/SyncContext'
import { syncFailureMessage, syncSummaryToMessage } from '../features/sync/syncPolicy'
import { syncRepository } from '../db/repositories/syncRepository'
import {
  commitJoin,
  currentPairingCode,
  type PairingPayload,
  validateJoinPairingCode,
} from '../services/syncService'
import type { RestorePreview } from '../services/backupService'

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="animate-fade-rise mt-6 px-4 sm:px-5">
      <h2 className="mb-2 px-1 text-secondary font-medium text-ink-secondary">{title}</h2>
      <div className="divide-y divide-line-inner overflow-hidden rounded-surface border border-line bg-surface shadow-card">
        {children}
      </div>
    </section>
  )
}

function RowLayout({ label, hint, trailing }: { label: string; hint?: string; trailing?: ReactNode }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-body text-ink-primary">{label}</span>
        {hint && <span className="mt-0.5 block text-secondary text-ink-tertiary">{hint}</span>}
      </span>
      {trailing}
    </>
  )
}

/** 可用项（链接） */
function RowLink({ to, label, hint }: { to: string; label: string; hint?: string }) {
  return (
    <Link
      to={to}
      className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors active:bg-surface-sunken focus-visible:outline-offset-[-3px]"
    >
      <RowLayout
        label={label}
        hint={hint}
        trailing={<Chevron />}
      />
    </Link>
  )
}

/** 可用项（按钮） */
function RowButton({
  label,
  hint,
  disabled,
  onClick,
}: {
  label: string
  hint?: string
  disabled?: boolean
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors active:bg-surface-sunken focus-visible:outline-offset-[-3px] disabled:opacity-50"
    >
      <RowLayout label={label} hint={hint} trailing={<Chevron />} />
    </button>
  )
}

function Chevron() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-tertiary">
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

const IOS_INSTALL_STEPS = `1. 使用 Safari 打开本页面
2. 点击底部「分享」按钮
3. 向下滚动，选择「添加到主屏幕」`

export default function SettingsPage() {
  const { toast, show } = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const { preference, resolved, setPreference } = useTheme()
  const { checkForUpdate } = usePwaUpdate()
  const { summary: syncSummary, syncNow, enabled: syncEnabled, conflicts } = useSync()
  const [checkingUpdate, setCheckingUpdate] = useState(false)

  const [busy, setBusy] = useState<'export' | 'read' | 'restore' | null>(null)
  const [pending, setPending] = useState<(RestorePreview & { file: File }) | null>(null)
  const [expiredFile, setExpiredFile] = useState<File | null>(null)
  const [iosOpen, setIosOpen] = useState(false)

  const standalone = isStandalone()
  const nativeIos = isIosApp()

  async function handleExport() {
    if (busy) return
    setBusy('export')
    try {
      const [{ exportBackup }, { saveBackupFile }] = await Promise.all([
        import('../services/backupService'),
        import('../services/saveBackupFile'),
      ])
      const { blob, fileName, summary } = await exportBackup()
      const result = await saveBackupFile(blob, fileName)
      show(result === 'cancelled' ? '已取消导出' : `已导出 ${summary.itemCount} 件物品的备份`)
    } catch {
      show('导出失败，请重试')
    } finally {
      setBusy(null)
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    // 重置 input，允许连续选择同一个文件重试
    e.target.value = ''
    if (file && !expiredFile) void openBackupPreview(file)
  }

  async function openBackupPreview(file: File) {
    if (busy || pending) return
    setExpiredFile(null)
    setBusy('read')
    try {
      const { previewBackup } = await import('../services/backupService')
      const result = await previewBackup(file)
      if (!result.ok) {
        show(result.error)
        return
      }
      setPending({ ...result, file })
    } catch {
      show('无法读取备份或本机状态，请重试')
    } finally {
      setBusy(null)
    }
  }

  async function handleConfirmRestore() {
    if (!pending || busy) return
    setBusy('restore')
    try {
      const { restoreFromPayload } = await import('../services/backupService')
      const outcome = await restoreFromPayload(pending.payload, pending.local)
      if (outcome === 'stale') {
        setExpiredFile(pending.file)
        return
      }
      show(pending.missingImageCount
        ? `记录已恢复，缺少 ${pending.missingImageCount} 张图片`
        : '已从备份恢复数据')
    } catch {
      show('恢复失败，当前数据未被改动')
    } finally {
      setPending(null)
      setBusy(null)
    }
  }

  const [syncing, setSyncing] = useState(false)
  const [busySync, setBusySync] = useState(false)
  const [confirmDisable, setConfirmDisable] = useState(false)
  const disabling = useRef(false)
  const [pairingCode, setPairingCode] = useState<string | null>(null)
  const [justCreatedRecovery, setJustCreatedRecovery] = useState(false)
  const pageGeneration = useRef(0)
  useLayoutEffect(() => () => {
    // 历史返回或原生导航可能先于云端核对完成。卸载时立即撤销尚未提交的选择。
    pageGeneration.current += 1
  }, [])
  const [pendingJoin, setPendingJoin] = useState<{
    payload: PairingPayload
    recordCount: number
    error?: string
  } | null>(null)

  useUpdateGuard(
    busySync || confirmDisable || pendingJoin !== null || pairingCode !== null ||
      busy !== null || pending !== null || expiredFile !== null,
    'settings-data',
  )

  const [online, setOnline] = useState(() => navigator.onLine !== false)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false)
    window.addEventListener('offline', update)
    window.addEventListener('online', update)
    return () => {
      window.removeEventListener('offline', update)
      window.removeEventListener('online', update)
    }
  }, [])

  // 已连接设备只在用户主动查看时读取恢复码。关闭同步或恢复备份后收起。
  useEffect(() => {
    if (!syncEnabled) {
      setConfirmDisable(false)
      setPairingCode(null)
      setJustCreatedRecovery(false)
    }
  }, [syncEnabled])

  const handleSyncNow = async () => {
    if (syncing || busySync || busy || !online) return
    setSyncing(true)
    try {
      const outcome = await syncNow()
      if (outcome.ok) show('同步完成')
      else if (outcome.errorKind === null) show('当前无法同步，请检查连接和同步设置')
      else show(syncFailureMessage(outcome.errorKind), 3500)
    } catch {
      show('同步失败，请稍后重试')
    } finally {
      setSyncing(false)
    }
  }

  // 云端登记和本机保存均已完成。首次传输失败只能重试同步，不能再创建空间。
  const handleCreated = async (code: string) => {
    setPairingCode(code)
    setJustCreatedRecovery(true)
    const outcome = await syncNow().catch(() => null)
    if (outcome?.ok) show('同步已开启，请保存恢复码')
    else show('空间已创建，首次同步未完成。请点「立即同步」重试。', 5000)
  }

  // 只有用户明确选择方向才提交。配对事务失败前可重试，提交后只能重试同步。
  const handleJoinChoice = async (direction: 'cloud' | 'local'): Promise<boolean> => {
    if (!pendingJoin) return false
    const generation = pageGeneration.current
    const { payload, recordCount } = pendingJoin
    try {
      if (direction === 'cloud') {
        if (recordCount === 0) return false
        const latest = await validateJoinPairingCode(payload)
        if (generation !== pageGeneration.current) return false
        if (!latest.ok) {
          setPendingJoin({ payload, recordCount, error: `无法核对云端记录，未清空本机。${syncFailureMessage(latest.reason, 'join')}。` })
          return false
        }
        if (latest.recordCount !== recordCount) {
          setPendingJoin({ payload, recordCount: latest.recordCount, error: '云端记录数已变化，未清空本机。请重新选择。' })
          return false
        }
      }
      await commitJoin(payload, direction)
    } catch {
      setPendingJoin({ payload, recordCount, error: '连接失败，本机数据未改变。请重试或取消。' })
      return false
    }

    setPairingCode(null)
    setJustCreatedRecovery(false)
    const outcome = await syncNow().catch(() => null)
    setPendingJoin(null)
    if (outcome?.ok) {
      show(direction === 'cloud' ? '已用云端数据恢复此设备' : '已启用同步，数据已同步')
    } else {
      show(direction === 'cloud'
        ? '已连接，本机原记录已清空。下载未完成，请点「立即同步」重试。'
        : '已连接，同步未完成。请点「立即同步」重试。', 5000)
    }
    return true
  }

  const handleCopyCode = async () => {
    if (!pairingCode) return
    try {
      await navigator.clipboard.writeText(pairingCode)
      show('恢复码已复制')
    } catch {
      show('无法自动复制，请选中恢复码手动复制', 3500)
    }
  }

  /** 关闭同步：清凭据但保留待推条目（用户数据一条不丢） */
  const handleDisableSync = async () => {
    if (disabling.current || !syncEnabled) return
    disabling.current = true
    setConfirmDisable(false)
    try {
      await syncRepository.disable()
      setPairingCode(null)
      setPendingJoin(null)
      show('已关闭同步，本地数据不受影响')
    } catch {
      show('未能关闭同步，请稍后重试')
    } finally {
      disabling.current = false
    }
  }

  /** 手动检查更新：强制忽略节流；结果用 toast 反馈，不制造版本管理页面 */
  const handleCheckUpdate = async () => {
    if (checkingUpdate) return
    setCheckingUpdate(true)
    show('正在检查更新…')
    try {
      const result = await checkForUpdate()
      if (result === 'up-to-date') show('当前已是线上最新版本')
      else if (result === 'updating') show('发现新版本，正在更新')
      else if (result === 'pending-blocked') show('新版本已就绪，将在当前操作完成后更新')
      else if (result === 'failed') show('未能完成线上版本检查，请稍后重试')
      else show('当前离线，联网后会自动检查更新')
    } catch {
      show('检查更新失败，请稍后重试')
    } finally {
      setCheckingUpdate(false)
    }
  }

  return (
    <div className="pt-[calc(16px+env(safe-area-inset-top))]">
      <div className="flex items-center gap-3 px-5">
        <OverviewBackButton />
        <h1 className="text-page-title text-ink-primary">设置</h1>
      </div>

      {/* 外观：三态主题。默认「跟随系统」，跟随期间系统日夜切换会实时生效 */}
      <Group title="外观">
        <div className="px-4 py-4">
          <RowLayout
            label="外观模式"
            hint={
              preference === 'system'
                ? `跟随系统 · 当前为${resolved === 'dark' ? '深色' : '浅色'}`
                : preference === 'dark'
                  ? '始终使用深色'
                  : '始终使用浅色'
            }
          />
          <div className="view-switch mt-3 [&_button]:min-h-11 [&_button]:text-secondary">
            <SegmentedControl
              ariaLabel="外观模式"
              value={preference}
              onChange={setPreference}
              options={[
                { value: 'system', label: '跟随系统' },
                { value: 'light', label: '浅色' },
                { value: 'dark', label: '深色' },
              ]}
            />
          </div>
        </div>
      </Group>

      <Group title="数据管理">
        <RowButton
          label="导出备份"
          hint={busy === 'export' ? '正在生成…' : '生成完整备份文件（ZIP）'}
          disabled={busy !== null || busySync}
          onClick={handleExport}
        />
        <RowButton
          label="恢复备份"
          hint={busy === 'read' ? '正在解析…' : busy === 'restore' ? '正在恢复…' : '从备份文件替换当前全部数据'}
          disabled={busy !== null || busySync}
          onClick={() => fileRef.current?.click()}
        />
      </Group>

      <Group title="内容管理">
        <RowLink to="/settings/categories" label="分类管理" hint="新增、重命名、排序、移动分类" />
        <RowLink to="/settings/tags" label="标签管理" hint="重命名、删除、合并标签" />
        <RowLink to="/settings/icons" label="物品图标库" hint={`浏览全部内置图标（共 ${PRESET_ICONS.length} 个）`} />
      </Group>

      <Group title="云端同步">
        {syncSummary === null ? (
          <p role="status" className="p-4 text-secondary text-ink-secondary">正在读取同步状态…</p>
        ) : !syncEnabled ? (
          <SyncSetup
            online={online}
            busy={busySync}
            blocked={busy !== null || pendingJoin !== null}
            onBusy={setBusySync}
            onValidated={setPendingJoin}
            onCreated={handleCreated}
          />
        ) : (
          <>
            <div className="flex items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <h3 className="flex items-center gap-2 text-item text-ink-primary">
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    className="shrink-0 text-accent" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M6 19a5 5 0 0 1-.8-9.94 7 7 0 0 1 13.7.94A4.5 4.5 0 0 1 18 19Z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                  已连接云端
                </h3>
                <p role="status" className="mt-1 text-secondary text-ink-secondary">
                  {syncSummaryToMessage(online ? syncSummary : {
                    kind: 'offline', pendingCount: 'pendingCount' in syncSummary ? syncSummary.pendingCount : 0,
                  }, Date.now())}
                </p>
              </div>
              <button type="button" disabled={syncing || busySync || !!busy || !online} onClick={handleSyncNow}
                className="min-h-11 shrink-0 rounded-pill bg-accent-soft px-3 text-secondary font-medium text-accent active:opacity-75 disabled:opacity-60">
                {syncing || busySync ? '同步中…' : '立即同步'}
              </button>
            </div>

            {!pairingCode ? (
              <RowButton
                label="查看恢复码"
                hint="换机或重新连接时使用"
                onClick={() => {
                  void currentPairingCode().then(code => {
                    if (code) setPairingCode(code)
                    else show('本机没有保存恢复码')
                  }).catch(() => show('无法读取本机恢复码，请稍后重试'))
                }}
                disabled={busySync}
              />
            ) : (
              <div className="px-4 pb-2 pt-3">
                <h3 className="text-item">{justCreatedRecovery ? '请保存恢复码' : '恢复码'}</h3>
                <p className="mt-1 text-secondary text-ink-secondary">凭此码可以访问云端数据，请勿分享。ZIP 备份不含恢复码。</p>
                <p className="mt-3 select-all break-all rounded-lg bg-surface-sunken px-3 py-2 font-mono text-caption text-ink-secondary">
                  {pairingCode}
                </p>
                <div className="mt-1 flex items-center justify-between">
                  <button type="button" onClick={() => void handleCopyCode()} className="min-h-11 rounded-md text-secondary font-medium text-accent">
                    复制恢复码
                  </button>
                  <button type="button" onClick={() => { setPairingCode(null); setJustCreatedRecovery(false) }}
                    className="min-h-11 min-w-11 rounded-md text-secondary text-ink-secondary">
                    {justCreatedRecovery ? '我已保存恢复码' : '收起'}
                  </button>
                </div>
              </div>
            )}

            <RowButton
              label="关闭同步"
              hint="仅断开本机，重新连接需要恢复码"
              disabled={busySync || syncing || !!busy}
              onClick={() => setConfirmDisable(true)}
            />
          </>
        )}
        <p className="flex items-start gap-2 px-4 py-3 text-caption leading-relaxed text-ink-secondary">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            className="mt-0.5 shrink-0" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="4" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path d="m3 17 4-4 3 3 6-6 5 5" />
          </svg>
          <span>照片和贴纸文件只保存在本机。<span className="inline-block">换机请用 ZIP 备份。</span></span>
        </p>
      </Group>

      <ConfirmDialog
        open={confirmDisable && syncEnabled}
        title="关闭本机同步？"
        message="请先保存恢复码，重新连接时需要它。关闭后会移除本机连接凭据，本机数据、待同步改动和云端记录都会保留。"
        confirmLabel="确认关闭"
        danger
        onConfirm={() => void handleDisableSync()}
        onCancel={() => setConfirmDisable(false)}
      />

      {pendingJoin && (
        <JoinSyncDialog
          recordCount={pendingJoin.recordCount}
          error={pendingJoin.error}
          onCancel={() => setPendingJoin(null)}
          onChoose={handleJoinChoice}
        />
      )}

      {conflicts.length > 0 && (
        <Group title="最近的覆盖记录">
          {conflicts.map((c) => (
            <div key={c.id} className="px-4 py-3">
              {c.reason === 'category-cycle' ? (
                <>
                  <p className="text-caption text-ink-secondary">分类：{c.entityId}</p>
                  <p className="mt-0.5 text-caption text-ink-tertiary">分类移动被云端拒绝：会形成循环，已保留云端分类状态。</p>
                </>
              ) : (
                <>
                  <p className="text-caption text-ink-secondary">
                    {c.entity === 'item' ? '物品' : c.entity === 'category' ? '分类' : '标签'}
                    ：{c.loserSummary ?? c.entityId}
                  </p>
                  <p className="mt-0.5 text-caption text-ink-tertiary">
                    已被另一台设备的修改覆盖（{c.winnerSummary ?? '—'}）
                  </p>
                </>
              )}
            </div>
          ))}
        </Group>
      )}

      <Group title="应用">
        {!nativeIos && (
          <>
            <RowButton
              label="在 iPhone 上安装"
              hint={standalone ? '已从主屏幕运行' : '添加到主屏幕后可全屏使用'}
              onClick={() => setIosOpen(true)}
            />
            <RowButton
              label="检查更新"
              hint={checkingUpdate ? '请保持联网，发现新版本后会自动应用' : '检查当前站点已部署的版本'}
              disabled={checkingUpdate || busy !== null}
              onClick={() => void handleCheckUpdate()}
            />
          </>
        )}
        <RowButton
          label={`关于 ${APP_NAME}`}
          hint={`v${APP_VERSION} · 数据保存在当前设备${nativeIos ? '应用' : '浏览器'}中`}
          onClick={() =>
            show(`${APP_NAME} · 数据保存在本机，请定期导出备份`)
          }
        />
      </Group>

      {/* 脚注：以一条 hairline 与内容区分开，保持安静但可读 */}
      <div className="mt-8 px-5">
        <div className="border-t border-line-inner pt-4">
          <p className="text-caption leading-relaxed text-ink-tertiary">
            {nativeIos ? '数据保存在当前设备的应用中，卸载应用或更换设备可能导致丢失。' : '数据保存在当前设备的浏览器存储中，清理浏览器数据或更换设备会导致丢失。'}
            定期使用「导出备份」是保护数据的可靠方式。
          </p>
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="application/zip,.zip"
        className="hidden"
        onChange={handleFileChange}
      />

      {pending && (
        <RestoreBackupDialog
          summary={pending.summary}
          missingImageCount={pending.missingImageCount}
          paired={pending.local.paired}
          pendingCount={pending.local.queueIds.size}
          deleteCount={pending.local.deleteCount}
          restoring={busy === 'restore'}
          onConfirm={handleConfirmRestore}
          onCancel={() => setPending(null)}
        />
      )}

      {expiredFile && (
        <ConfirmDialog
          open
          title="备份预览已过期"
          message="本机数据或同步状态已变化，本次未恢复。请重新预览后再决定。"
          confirmLabel="重新预览"
          onConfirm={() => void openBackupPreview(expiredFile)}
          onCancel={() => setExpiredFile(null)}
        />
      )}

      <AlertDialog
        open={iosOpen}
        title={standalone ? '已从主屏幕运行' : '在 iPhone 上安装'}
        message={standalone ? '当前已通过主屏幕图标启动。' : IOS_INSTALL_STEPS}
        onClose={() => setIosOpen(false)}
      />

      {toast}
    </div>
  )
}
