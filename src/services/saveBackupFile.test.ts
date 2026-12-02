import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { Capacitor } from '@capacitor/core'
import { saveBackupFile } from './saveBackupFile'

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: vi.fn(() => 'web') },
  CapacitorHttp: { request: vi.fn() },
}))
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: { writeFile: vi.fn(), deleteFile: vi.fn() },
  Directory: { Cache: 'CACHE' },
}))
vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn() } }))

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('iOS backup export', () => {
  beforeEach(() => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
    vi.stubGlobal('FileReader', class {
      result = 'data:application/zip;base64,YWJj'
      onload: (() => void) | null = null
      readAsDataURL() { this.onload?.() }
    })
    vi.spyOn(Filesystem, 'writeFile').mockResolvedValue({ uri: 'file:///cache/backup.zip' })
    vi.spyOn(Filesystem, 'deleteFile').mockResolvedValue()
  })

  it('shares the ZIP through the system and removes the temporary copy', async () => {
    const share = vi.spyOn(Share, 'share').mockResolvedValue({ activityType: 'save' })
    await expect(saveBackupFile(new Blob(['abc']), 'backup.zip')).resolves.toBe('saved')
    expect(Filesystem.writeFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'backup.zip', data: 'YWJj' }))
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ files: ['file:///cache/backup.zip'] }))
    expect(Filesystem.deleteFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'backup.zip' }))
  })

  it('does not report a cancelled share as an export and removes the temporary copy', async () => {
    vi.spyOn(Share, 'share').mockRejectedValue(new Error('Share canceled'))
    await expect(saveBackupFile(new Blob(['abc']), 'backup.zip')).resolves.toBe('cancelled')
    expect(Filesystem.deleteFile).toHaveBeenCalledOnce()
  })
})
