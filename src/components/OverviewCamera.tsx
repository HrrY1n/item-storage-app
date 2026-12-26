import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { Category } from '../domain/types'
import AiRecognitionSheet from './AiRecognitionSheet'

const empty = { name: '', note: '', categoryName: '', priceText: '', purchaseDate: '', purchasePlatform: '' }

export default function OverviewCamera({ categories, covered }: { categories: Category[]; covered: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [ready, setReady] = useState(false)
  const [capture, setCapture] = useState<File | null>(null)
  const [editor, setEditor] = useState(false)
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (covered) { setOpen(false); return }
    if (!open) return
    let disposed = false
    let stream: MediaStream | undefined
    const stop = () => stream?.getTracks().forEach(track => track.stop())
    const hide = () => { if (document.hidden) { stop(); setOpen(false) } }
    const acquire = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal: 'environment'}}, audio: false})
        if (disposed || !video.current) { stop(); return }
        video.current.srcObject = stream
        await video.current.play()
        if (!disposed) setReady(true)
      } catch {
        if (!disposed) { setError('相机暂不可用，可以从相册选择物品照片。'); setOpen(false); setEditor(true) }
      }
    }
    void acquire()
    document.addEventListener('visibilitychange', hide)
    return () => { disposed = true; stop(); document.removeEventListener('visibilitychange', hide) }
  }, [open, covered])
  async function shoot() {
    const camera = video.current
    if (!camera?.videoWidth || !ready) return
    const canvas = document.createElement('canvas')
    canvas.width = camera.videoWidth
    canvas.height = camera.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(camera, 0, 0)
    canvas.toBlob(blob => {
      if (!blob) { setError('拍摄失败，请重试'); return }
      setCapture(new File([blob], '物品.jpg', {type:'image/jpeg'})); setOpen(false); setEditor(true)
    }, 'image/jpeg', 0.86)
  }
  return <div className="mt-1">
    {open ? <div className="mx-auto grid max-w-lg grid-cols-[minmax(0,1fr)_60px] gap-2 rounded-sheet border border-line bg-surface p-2">
      <div className="relative grid aspect-square place-items-center overflow-hidden rounded-card bg-surface-sunken">
        <video ref={video} muted playsInline autoPlay className={`absolute inset-0 h-full w-full object-cover ${ready ? '' : 'invisible'}`}/>
        {!ready && <p role="status" className="px-3 text-center text-secondary text-ink-secondary">正在打开相机…</p>}
      </div>
      <div className="flex flex-col items-center justify-between py-2">
        <button type="button" aria-label="关闭相机" className="h-11 w-11 rounded-full bg-surface-sunken text-2xl text-ink-primary press:opacity-70" onClick={() => setOpen(false)}>×</button>
        <button type="button" aria-label="拍摄物品并识别" disabled={!ready} className="press-primary h-12 w-12 rounded-full border-4 border-accent-line bg-accent disabled:opacity-40" onClick={() => void shoot()}/>
      </div></div> : <button className="press-text mx-auto flex min-h-11 items-center px-2" aria-label="打开 AI 物品相机" onClick={() => { setError(''); setReady(false); setOpen(true) }}>
        <span className="inline-flex items-center gap-1.5 rounded-pill bg-accent-soft px-3 py-1.5 text-secondary font-medium text-accent"><span aria-hidden>✦</span> AI 识物</span></button>}
    {error && <p role="status" className="text-center text-caption text-ink-secondary">{error}</p>}
    <AiRecognitionSheet open={editor} initialFile={capture} onClose={() => { setEditor(false); setCapture(null) }} categories={categories} current={empty} allowPurchaseInfo
      onApply={recognizedItem => navigate('/items/new', {state: {itemBackground: location, recognizedItem}})}/>
  </div>
}
