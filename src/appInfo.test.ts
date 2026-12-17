import { describe, expect, it } from 'vitest'
import html from '../index.html?raw'
import ios from '../ios/App/App/Info.plist?raw'
import project from '../ios/App/App.xcodeproj/project.pbxproj?raw'
import capacitor from '../capacitor.config'
import { APP_NAME } from './appInfo'
import { db } from './db/db'

describe('Itemory 更名兼容性', () => {
  it('网页和 iOS 的显示名称与应用内一致', () => {
    expect(APP_NAME).toBe('Itemory')
    expect(html).toContain('<title>' + APP_NAME + '</title>')
    expect(html).toContain('name="apple-mobile-web-app-title" content="' + APP_NAME + '"')
    expect(capacitor.appName).toBe(APP_NAME)
    const metadata = ios.replace(/>\s+</g, '><')
    expect(metadata).toContain('<key>CFBundleDisplayName</key><string>' + APP_NAME + '</string>')
    expect(metadata).toContain('<key>CFBundleName</key><string>' + APP_NAME + '</string>')
  })

  it('继续打开原来的本地存储空间', () => {
    expect(db.name).toBe('PrivateItemLibraryDB')
    expect(capacitor.appId).toBe('io.github.hrry1n.markitem')
    const identifiers = Array.from(project.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g), m => m[1])
    expect(identifiers.length).toBeGreaterThanOrEqual(2)
    expect(new Set(identifiers)).toEqual(new Set([capacitor.appId]))
    expect(capacitor.server?.hostname ?? 'localhost').toBe('localhost')
    expect(capacitor.server?.iosScheme ?? 'capacitor').toBe('capacitor')
    expect(capacitor.server?.url).toBeUndefined()
  })
})
