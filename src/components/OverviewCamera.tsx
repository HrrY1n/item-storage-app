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
  return <div className="mt-3">
    {open ? <div className="mx-auto grid max-w-lg grid-cols-[1fr_68px] gap-2 overflow-hidden rounded-sheet bg-black p-2 text-white">
      <video ref={video} muted playsInline autoPlay className="aspect-square w-full rounded-card bg-neutral-900 object-cover"/>
      <div className="flex flex-col items-center justify-between py-2"><strong>AI</strong>
        <button aria-label="关闭相机" className="h-12 w-12 rounded-full bg-red-600 text-2xl" onClick={() => setOpen(false)}>×</button>
        <button aria-label="拍摄物品并识别" disabled={!ready} className="h-12 w-12 rounded-full border-4 border-neutral-400 bg-white disabled:opacity-40" onClick={() => void shoot()}/>
      </div></div> : <button className="mx-auto flex min-h-11 items-center px-2" aria-label="打开 AI 物品相机" onClick={() => { setError(''); setReady(false); setOpen(true) }}>
        <span className="rounded-pill bg-ink-solid px-10 py-1 text-secondary text-ink-inverse">✦ AI</span></button>}
    {error && <p role="status" className="text-center text-caption text-ink-secondary">{error}</p>}
    <AiRecognitionSheet open={editor} initialFile={capture} onClose={() => { setEditor(false); setCapture(null) }} categories={categories} current={empty} allowPurchaseInfo
      onApply={recognizedItem => navigate('/items/new', {state: {itemBackground: location, recognizedItem}})}/>
  </div>
}
