import { useMemo, useRef, useState } from 'react'
import { useItemTagLinks, useItems, useTags } from '../features/data/hooks'
import { tagRepository } from '../db/repositories/tagRepository'
import PageHeader from '../components/PageHeader'
import DetailMenu, { DetailMenuItem, MoreIcon } from '../components/DetailMenu'
import ConfirmDialog, { FormDialog } from '../components/Dialogs'
import { useToast } from '../components/Toast'

type TagAction = { tagId: string; kind: 'menu' | 'rename' | 'merge' | 'delete' }

export default function TagManagePage() {
  const tags = useTags()
  const links = useItemTagLinks()
  const items = useItems()
  const { toast, show } = useToast()

  const [newName, setNewName] = useState('')
  const menuButton = useRef<HTMLButtonElement>(null)
  const [action, setAction] = useState<TagAction | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const counts = useMemo(() => {
    const result = new Map<string, number>()
    if (!items || !links) return result
    const active = new Set(items.map(item => item.id))
    for (const { itemId, tagId } of links) {
      if (active.has(itemId)) result.set(tagId, (result.get(tagId) ?? 0) + 1)
    }
    return result
  }, [items, links])

  if (!tags || !links || !items) return null

  const target = action && tags.find(tag => tag.id === action.tagId)
  const closeAction = () => setAction(null)

  const run = async (fn: () => Promise<unknown>, okMessage: string) => {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      show(okMessage)
    } catch (e) {
      show(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  const handleCreate = () => {
    const raw = newName.trim()
    if (!raw) return
    void run(async () => {
      await tagRepository.create(raw)
      setNewName('')
    }, '已新增标签')
  }

  const handleRename = () => {
    if (!target || !renameValue.trim()) return
    void run(async () => {
      await tagRepository.rename(target.id, renameValue)
      closeAction()
    }, '已重命名')
  }

  const handleMerge = () => {
    if (!target || !mergeTargetId) return
    void run(async () => {
      await tagRepository.merge(target.id, mergeTargetId)
      closeAction()
    }, '已合并到目标标签')
  }

  const handleDelete = () => {
    if (!target) return
    closeAction()
    void run(() => tagRepository.delete(target.id), `已删除 #${target.name}`)
  }

  return (
    <div>
      <PageHeader title="标签管理" />
      <div className="px-5 pt-4">
        {/* 新增 */}
        <div className="flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleCreate()
              }
            }}
            aria-label="新增标签" placeholder="新增标签，如：冬季"
            className="field-control h-12 min-w-0 flex-1 rounded-control bg-surface px-4 text-[16px] text-ink-primary shadow-card outline-none transition-colors placeholder:text-ink-faint"
          />
          <button
            type="button"
            onClick={handleCreate}
            disabled={!newName.trim() || busy}
            className={`h-12 shrink-0 rounded-control px-4 text-secondary transition-colors ${
              newName.trim() && !busy
                ? 'press-solid bg-ink-solid font-medium text-ink-inverse'
                : 'bg-surface-sunken text-ink-faint'
            }`}
          >
            添加
          </button>
        </div>
        <p className="mt-2 px-1 text-caption text-ink-tertiary">
          同名标签自动去重（忽略大小写、空白与 # 前缀）
        </p>

        {/* 标签列表 */}
        {tags.length === 0 ? (
          <p className="mt-8 text-center text-secondary text-ink-tertiary">还没有标签</p>
        ) : (
          <div className="mt-3 divide-y divide-line-inner overflow-hidden rounded-surface border border-line bg-surface shadow-card">
            {tags.map(tag => (
              <div key={tag.id} className="flex min-h-[54px] items-center gap-2 pl-4 pr-2">
                <span className="min-w-0 flex-1 py-3 text-body text-ink-primary [overflow-wrap:anywhere]">#{tag.name}</span>
                <span className="num shrink-0 text-caption text-ink-tertiary">{counts.get(tag.id) ?? 0} 件</span>
                <button type="button" aria-label={`更多操作，标签 #${tag.name}`} aria-haspopup="dialog"
                  aria-expanded={action?.kind === 'menu' && action.tagId === tag.id}
                  className="press-icon grid h-11 w-11 shrink-0 place-items-center text-ink-secondary"
                  onClick={event => {
                    menuButton.current = event.currentTarget
                    menuButton.current.focus({ preventScroll: true })
                    setAction({ tagId: tag.id, kind: 'menu' })
                  }}>
                  <MoreIcon />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {target && <>
        <DetailMenu open={action?.kind === 'menu'} anchor={menuButton} besideRow label={`标签操作 #${target.name}`} onClose={closeAction}>
          <DetailMenuItem icon="edit" onClick={() => {
            setRenameValue(target.name)
            setAction({ tagId: target.id, kind: 'rename' })
          }}>重命名</DetailMenuItem>
          <DetailMenuItem icon="merge" disabled={tags.length === 1} onClick={() => {
            setMergeTargetId(null)
            setAction({ tagId: target.id, kind: 'merge' })
          }}>合并</DetailMenuItem>
          <DetailMenuItem icon="delete" className="detail-menu-group text-danger"
            onClick={() => setAction({ tagId: target.id, kind: 'delete' })}>删除</DetailMenuItem>
        </DetailMenu>

        <FormDialog open={action?.kind === 'rename'} title={`重命名 #${target.name}`} onClose={closeAction}>
          <input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            data-modal-autofocus
            aria-label="标签新名称" placeholder="新名称"
            className="field-control h-12 w-full rounded-control bg-surface px-4 text-[16px] text-ink-primary outline-none transition-colors placeholder:text-ink-faint"
          />
          <button
            type="button"
            onClick={handleRename}
            disabled={!renameValue.trim() || busy}
            className={`mt-4 flex h-12 w-full items-center justify-center rounded-control text-secondary font-medium transition-colors ${
              renameValue.trim() && !busy ? 'press-solid bg-ink-solid text-ink-inverse' : 'bg-surface-sunken text-ink-faint'
            }`}
          >
            保存
          </button>
        </FormDialog>

        {/* 合并 */}
        <FormDialog open={action?.kind === 'merge'} title={`把 #${target.name} 合并到…`} onClose={closeAction}>
          <div className="max-h-[240px] choice-list overflow-y-auto rounded-control border border-line">
            {tags
              .filter((t) => t.id !== target.id)
              .map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setMergeTargetId(t.id)}
                  aria-pressed={mergeTargetId === t.id}
                  className="choice-chip choice-tick flex min-h-11 w-full items-center rounded-control text-left text-body"
                >
                  <span className="min-w-0 py-2">#{t.name}</span>
                  <span className="ml-2 shrink-0 text-caption text-ink-tertiary">
                    {counts.get(t.id) ?? 0} 件
                  </span>
                </button>
              ))}
          </div>
          <button
            type="button"
            onClick={handleMerge}
            disabled={!tags.some(tag => tag.id === mergeTargetId) || busy}
            className={`mt-4 flex h-12 w-full items-center justify-center rounded-control text-secondary font-medium transition-colors ${
              mergeTargetId && !busy ? 'press-solid bg-ink-solid text-ink-inverse' : 'bg-surface-sunken text-ink-faint'
            }`}
          >
            合并（源标签将被删除）
          </button>
        </FormDialog>

        {/* 删除确认 */}
        <ConfirmDialog
          open={action?.kind === 'delete'}
          title={`删除标签 #${target.name}？`}
          message={`将同时从 ${counts.get(target.id) ?? 0} 件物品上移除该标签。`}
          confirmLabel="删除"
          cancelLabel="取消"
          danger
          onConfirm={handleDelete}
          onCancel={closeAction}
        />
      </>}
      {toast}
    </div>
  )
}
