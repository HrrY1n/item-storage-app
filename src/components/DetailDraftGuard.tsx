import { useEffect, type RefObject } from 'react'
import { useBlocker } from 'react-router'
import { useUpdateGuard } from '../features/pwa/PwaUpdateContext'
import ConfirmDialog from './Dialogs'

export default function DetailDraftGuard({ dirty, saving, committed }: {
  dirty: boolean; saving: boolean; committed: RefObject<boolean>
}) {
  useUpdateGuard(true, 'item-detail-edit')
  const blocker = useBlocker(() => !committed.current && (dirty || saving))
  useEffect(() => {
    if (!dirty && !saving) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (committed.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty, saving, committed])
  useEffect(() => {
    if (saving && blocker.state === 'blocked') blocker.reset()
  }, [saving, blocker])
  return <ConfirmDialog open={!saving && blocker.state === 'blocked'} title="放弃此次修改？" confirmLabel="放弃修改" cancelLabel="继续编辑" danger
    onConfirm={() => { if (blocker.state === 'blocked') blocker.proceed() }}
    onCancel={() => { if (blocker.state === 'blocked') blocker.reset() }} />
}
