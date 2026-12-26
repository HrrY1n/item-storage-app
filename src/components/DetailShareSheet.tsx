import { useEffect, useState } from 'react'
import { APP_NAME } from '../appInfo'
import ModalSheet from './ModalSheet'
import { isIosApp } from '../services/apiClient'
import { itemQRCode } from '../services/itemMedia'

function loadImage(url: string) {
  const image = new Image()
  image.src = url
  return image.decode().then(() => image)
}

async function renderCard(name: string, caption: string, cover: string, qr: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 840
  canvas.height = 960
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法生成卡片')
  const image = await loadImage(cover)
  ctx.fillStyle = qr ? '#fff' : '#f4eff7'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const ratio = Math.min(580 / image.naturalWidth, 560 / image.naturalHeight)
  ctx.imageSmoothingEnabled = !qr
  const width = image.naturalWidth * ratio
  const height = image.naturalHeight * ratio
  ctx.drawImage(image, (840 - width) / 2, 36 + (560 - height) / 2, width, height)
  ctx.fillStyle = '#24212a'
  ctx.font = '600 52px system-ui'
  const graphemes = Array.from(name)
  const lines: string[] = ['']
  for (const glyph of graphemes) {
    const last = lines.length - 1
    if (ctx.measureText(lines[last] + glyph).width > 736) {
      if (lines.length === 2) { lines[last] = lines[last].slice(0,-1) + '…'; break }
      lines.push(glyph)
    } else lines[last] += glyph
  }
  lines.forEach((line,i) => ctx.fillText(line, 52, 690 + i * 64, 736))
  ctx.font = '32px system-ui'
  ctx.fillStyle = '#625f66'
  ctx.fillText(caption, 52, 839, 736)
  ctx.font = '25px system-ui'
  ctx.fillText(APP_NAME, 52, 908)
  return canvas.toDataURL('image/png')
}

async function shareCard(image: string, name: string) {
  const path = 'item-card-' + crypto.randomUUID() + '.png'
  if (isIosApp()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
    const file = await Filesystem.writeFile({ path, directory: Directory.Cache, data: image.slice(image.indexOf(',') + 1) })
    try {
      await Share.share({ title: name, files: [file.uri] })
    } finally {
      await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {})
    }
  } else {
    const blob = await (await fetch(image)).blob()
    const file = new File([blob], path, { type: 'image/png' })
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ title: name, files: [file] })
    else {
      const link = document.createElement('a')
      link.href = image
      link.download = path
      link.click()
    }
  }
}

export default function DetailShareSheet({ mode, onClose, name, id, icon, caption }: {
  mode: 'share' | 'qr'; onClose: () => void; name: string; id: string; icon: string; caption: string
}) {
  const [image, setImage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const qr = mode === 'qr'
  const title = qr ? '物品二维码' : '分享物品卡片'
  useEffect(() => {
    let active = true
    setImage('')
    setError('')
    const cover = qr ? itemQRCode(name + '\n' + id) : Promise.resolve(icon)
    cover.then(url => renderCard(name, qr ? id : caption, url, qr)).then(data => {
      if (active) setImage(data)
    }).catch(() => { if (active) setError('卡片生成失败，请重新打开。') })
    return () => { active = false }
  }, [name, id, icon, caption, qr])
  const share = async () => {
    if (!image || busy) return
    setBusy(true)
    try { await shareCard(image, name) }
    catch (e) {
      if (!(e instanceof Error && (e.name === 'AbortError' || /cancel/i.test(e.message)))) setError('分享失败，请重试')
    } finally { setBusy(false) }
  }
  return <ModalSheet open onClose={onClose} label={title} variant="picker" size="preview">
    <header className="flex shrink-0 items-center justify-between px-5 py-2">
      <h2 tabIndex={-1} data-modal-autofocus className="text-section outline-none">{title}</h2>
      <button type="button" className="sheet-action text-right text-accent" onClick={onClose}>完成</button>
    </header>
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-[calc(24px+env(safe-area-inset-bottom))] text-center">
      <div className="flex min-h-0 flex-1 items-center justify-center">
        {image ? <img src={image} className="max-h-full max-w-full rounded-surface" alt={title+'预览'} /> : !error && <p role="status">正在生成…</p>}
      </div>
      {error && <p role="alert" className="text-danger">{error}</p>}
      <button disabled={!image || busy} onClick={() => void share()} className="press-primary min-h-12 w-full shrink-0 rounded-control bg-accent text-ink-inverse disabled:opacity-50">{qr ? '分享二维码' : '分享卡片'}</button>
    </div>
  </ModalSheet>
}
