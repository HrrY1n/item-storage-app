import { APP_NAME } from '../appInfo'
import { isIosApp } from './apiClient'
import { downloadBlob } from './backupService'

function readAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('无法读取备份'))
    reader.onload = () => {
      const result = reader.result
      if (typeof result !== 'string' || !result.includes(',')) return reject(new Error('无法读取备份'))
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.readAsDataURL(blob)
  })
}

/** On iOS, let the user save the ZIP through the system share sheet. */
export async function saveBackupFile(blob: Blob, fileName: string): Promise<'saved' | 'cancelled'> {
  if (!isIosApp()) {
    downloadBlob(blob, fileName)
    return 'saved'
  }
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ])
  const data = await readAsBase64(blob)
  const file = await Filesystem.writeFile({ path: fileName, directory: Directory.Cache, data })
  try {
    await Share.share({ title: `${APP_NAME} 备份`, files: [file.uri] })
    return 'saved'
  } catch (error) {
    if (error instanceof Error && error.message === 'Share canceled') return 'cancelled'
    throw error
  } finally {
    // The selected destination has its own copy; don't leave a private backup in cache.
    await Filesystem.deleteFile({ path: fileName, directory: Directory.Cache }).catch(() => {})
  }
}
