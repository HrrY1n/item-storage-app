import { describe, expect, it } from 'vitest'
import { pinchDensity } from './useGridPinch'

describe('two-finger card density', () => {
  it('shrinks and enlarges one or two levels', () => {
    expect(pinchDensity('large', 0.75)).toBe('compact')
    expect(pinchDensity('large', 0.5)).toBe('icons')
    expect(pinchDensity('icons', 1.4)).toBe('compact')
    expect(pinchDensity('icons', 1.9)).toBe('large')
  })

  it('ignores small fluctuations and clamps the limits', () => {
    expect(pinchDensity('compact', 0.96)).toBe('compact')
    expect(pinchDensity('compact', 1.08)).toBe('compact')
    expect(pinchDensity('large', 2.4)).toBe('large')
    expect(pinchDensity('icons', 0.3)).toBe('icons')
    expect(pinchDensity('compact', 0)).toBe('compact')
  })
})
