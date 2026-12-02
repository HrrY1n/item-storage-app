import { Capacitor, registerPlugin } from '@capacitor/core'
import { ulid } from 'ulid'
import type { Asset } from '../domain/types'

type ImageMode = 'photo' | 'camera' | 'sticker'
type HapticKind = 'selection' | 'success'
interface DateOptions { value: string; min?: string; max?: string; label: string }
interface PickedImage { base64: string; mime: string; width: number; height: number }
const native = registerPlugin<{
  pickImage(input: { mode: ImageMode | 'scan' }): Promise<Partial<PickedImage> & { code?: string }>
  pickDate(input: DateOptions): Promise<{ value?: string }>
  qrCode(input: { text: string }): Promise<{ base64: string }>
  calendarEvent(input: { date: string; title: string }): Promise<{ saved: boolean }>
  haptic(input: { kind: HapticKind }): Promise<void>
}>('ItemTools')

export function hasNativeItemTools(): boolean {
  return Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('ItemTools')
}

export function playItemHaptic(kind: HapticKind): void {
  if (hasNativeItemTools()) void native.haptic({ kind }).catch(() => {})
}

export async function pickNativeDate(options: DateOptions): Promise<string | null> {
  return (await native.pickDate(options)).value ?? null
}

export async function scanItemQRCode(): Promise<string | null> {
  const result = await native.pickImage({ mode: 'scan' })
  return result.code?.trim().split('\n').at(-1) ?? null
}

export async function itemQRCode(text: string): Promise<string> {
  return 'data:image/png;base64,' + (await native.qrCode({ text })).base64
}

export async function addNativeCalendarEvent(date: string, title: string): Promise<boolean> {
  return (await native.calendarEvent({ date, title })).saved
}

function asset(blob: Blob, width: number, height: number): Asset {
  return { id: ulid(), kind: 'from_photo', mime: blob.type, path: null, blob, width, height,
    styleVersion: null, promptVersion: null, sourceAssetId: null, createdAt: new Date().toISOString() }
}

function canvasBlob(canvas: HTMLCanvasElement, mime: string): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob)
    else reject(new Error('无法生成图片'))
  }, mime, 0.85))
}

export async function makeEmojiCover(emoji: string): Promise<Asset> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 320
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法绘制表情图标')
  ctx.font = '240px "Apple Color Emoji", "Segoe UI Emoji", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(emoji, 160, 172, 292)
  return asset(await canvasBlob(canvas, 'image/png'), 320, 320)
}

async function chooseFile(camera: boolean): Promise<File | null> {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/*'
  if (camera) input.capture = 'environment'
  return new Promise(resolve => {
    input.oncancel = () => resolve(null)
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.click()
  })
}

export async function pickItemImage(mode: ImageMode): Promise<Asset | null> {
  if (hasNativeItemTools()) {
    const result = await native.pickImage({ mode })
    if (!result.base64 || !result.width || !result.height || !result.mime) return null
    const raw = atob(result.base64)
    const bytes = Uint8Array.from(raw, ch => ch.charCodeAt(0))
    return asset(new Blob([bytes], { type: result.mime }), result.width, result.height)
  }
  if (mode === 'sticker') throw new Error('请在 iPhone App 中制作主体贴纸')
  const file = await chooseFile(mode === 'camera')
  if (!file) return null
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法读取照片')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return asset(await canvasBlob(canvas, file.type === 'image/png' ? 'image/png' : 'image/jpeg'), canvas.width, canvas.height)
  } finally { URL.revokeObjectURL(url) }
}
