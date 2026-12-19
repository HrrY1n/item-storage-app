import { describe, expect, it } from 'vitest'
import {
  calculateDailyCostCents,
  calculateOwnershipDays,
  calculateTotalCostCents,
  centsToPriceInput,
  formatCents,
  formatCentsCard,
  formatCentsCompact,
  formatPurchaseDate,
  parseDateToDayNumber,
  parsePriceInput,
  validatePriceInput,
  platformLabel,
  todayString,
} from './purchase'

describe('parseDateToDayNumber', () => {
  it('合法日期转 UTC 日序号', () => {
    expect(parseDateToDayNumber('1970-01-01')).toBe(0)
    expect(parseDateToDayNumber('1970-01-02')).toBe(1)
  })

  it('非法格式 / 非法日历日返回 null', () => {
    expect(parseDateToDayNumber('2026-1-1')).toBeNull()
    expect(parseDateToDayNumber('2026/01/01')).toBeNull()
    expect(parseDateToDayNumber('2026-13-01')).toBeNull()
    expect(parseDateToDayNumber('2026-02-30')).toBeNull()
    expect(parseDateToDayNumber('')).toBeNull()
  })
})

describe('calculateOwnershipDays（按日历日，含购买当天）', () => {
  it('今天购买 = 1 天', () => {
    expect(calculateOwnershipDays('2026-10-03', '2026-10-03')).toBe(1)
  })

  it('昨天购买 = 2 天', () => {
    expect(calculateOwnershipDays('2026-10-02', '2026-10-03')).toBe(2)
  })

  it('跨月', () => {
    expect(calculateOwnershipDays('2026-09-30', '2026-10-03')).toBe(4)
  })

  it('跨年', () => {
    expect(calculateOwnershipDays('2025-12-31', '2026-01-02')).toBe(3)
  })

  it('闰年：2024-02-29 → 2024-03-01 = 2 天', () => {
    expect(calculateOwnershipDays('2024-02-29', '2024-03-01')).toBe(2)
  })

  it('长周期：2026-01-01 → 2026-10-03 = 276 天', () => {
    expect(calculateOwnershipDays('2026-01-01', '2026-10-03')).toBe(276)
  })

  it('未来日期 → null', () => {
    expect(calculateOwnershipDays('2026-10-04', '2026-10-03')).toBeNull()
  })

  it('非法日期 → null（不抛错）', () => {
    expect(calculateOwnershipDays('not-a-date', '2026-10-03')).toBeNull()
  })
})

describe('calculateTotalCostCents（总投入 = 购买价格 + 附加花费）', () => {
  it('两者都有：10000 + 2000 = 12000', () => {
    expect(calculateTotalCostCents(10_000, 2_000)).toBe(12_000)
  })

  it('只有购买价格：原值返回（附加花费按 0 计）', () => {
    expect(calculateTotalCostCents(10_000, null)).toBe(10_000)
  })

  it('只有附加花费：¥299 也能算出总投入', () => {
    expect(calculateTotalCostCents(null, 29_900)).toBe(29_900)
  })

  it('两者都为 null → null（不显示为 ¥0.00）', () => {
    expect(calculateTotalCostCents(null, null)).toBeNull()
  })

  it('两者都为 0（赠品）→ 0', () => {
    expect(calculateTotalCostCents(0, 0)).toBe(0)
  })

  it('负数 / 非有限数（脏数据）→ null', () => {
    expect(calculateTotalCostCents(-1, 0)).toBeNull()
    expect(calculateTotalCostCents(0, -1)).toBeNull()
    expect(calculateTotalCostCents(Number.NaN, 0)).toBeNull()
  })
})

describe('calculateDailyCostCents（基于总投入，而非仅购买价格）', () => {
  it('基本：¥1000 / 今天购买 = 100000 分/天', () => {
    expect(calculateDailyCostCents(100_000, '2026-10-03', '2026-10-03')).toBe(100_000)
  })

  it('¥1499 / 276 天 ≈ 543.1 分', () => {
    const cost = calculateDailyCostCents(149_900, '2026-01-01', '2026-10-03')
    expect(cost).not.toBeNull()
    expect(Math.round(cost!)).toBe(543)
  })

  it('价格为 0（赠品）→ 0', () => {
    expect(calculateDailyCostCents(0, '2026-01-01', '2026-10-03')).toBe(0)
  })

  it('只有附加花费（无购买价格）也能算日均：¥299 / 276 天', () => {
    const total = calculateTotalCostCents(null, 29_900)
    expect(total).toBe(29_900)
    const cost = calculateDailyCostCents(total, '2026-01-01', '2026-10-03')
    expect(cost).not.toBeNull()
    expect(Math.round(cost!)).toBe(108)
  })

  it('总投入含附加花费：¥100 + ¥20 / 2 天 = 60 分/天', () => {
    const total = calculateTotalCostCents(10_000, 2_000)
    expect(calculateDailyCostCents(total, '2026-10-02', '2026-10-03')).toBe(6_000)
  })

  it('缺总投入或缺日期 → null', () => {
    expect(calculateDailyCostCents(null, '2026-01-01')).toBeNull()
    expect(calculateDailyCostCents(100, null)).toBeNull()
    expect(calculateDailyCostCents(null, null)).toBeNull()
  })

  it('未来日期 / 负价格 → null', () => {
    expect(calculateDailyCostCents(100, '2027-01-01', '2026-10-03')).toBeNull()
    expect(calculateDailyCostCents(-1, '2026-01-01', '2026-10-03')).toBeNull()
  })
})

describe('parsePriceInput / centsToPriceInput', () => {
  it('支持整数 / 一位小数 / 两位小数', () => {
    expect(parsePriceInput('1499')).toBe(149_900)
    expect(parsePriceInput('1499.9')).toBe(149_990)
    expect(parsePriceInput('1499.99')).toBe(149_999)
    expect(parsePriceInput('0')).toBe(0)
  })

  it('空串 / 非法 / 三位小数 / 负数 → null', () => {
    expect(parsePriceInput('')).toBeNull()
    expect(parsePriceInput('  ')).toBeNull()
    expect(parsePriceInput('abc')).toBeNull()
    expect(parsePriceInput('12.999')).toBeNull()
    expect(parsePriceInput('-5')).toBeNull()
    expect(parsePriceInput('1.2.3')).toBeNull()
    expect(parsePriceInput('.5')).toBeNull()
    expect(parsePriceInput('12.')).toBeNull()
    expect(parsePriceInput('90071992547410')).toBeNull()
  })

  it('提交允许留空和真实零金额，但不能把不完整的非空输入当作未填写', () => {
    for (const raw of ['', '  ', '0', '0.50', '12.34']) {
      expect(validatePriceInput(raw, '购买价格')).toBeNull()
    }
    for (const raw of ['.5', '12.', '.', '-1', '12.345', '90071992547410']) {
      expect(validatePriceInput(raw, '购买价格')).toContain('购买价格格式不正确')
    }
    expect(validatePriceInput('.5', '出售金额')).toContain('出售金额格式不正确')
  })

  it('回填：分 → 输入文本', () => {
    expect(centsToPriceInput(149_900)).toBe('1499')
    expect(centsToPriceInput(149_990)).toBe('1499.9')
    expect(centsToPriceInput(149_999)).toBe('1499.99')
  })
})

describe('格式化与平台映射', () => {
  it('formatCents', () => {
    expect(formatCents(149_900)).toBe('¥1,499.00')
    expect(formatCents(543)).toBe('¥5.43')
    expect(formatCents(0)).toBe('¥0.00')
  })

  it('formatCentsCompact：满千使用 k，小额保留两位', () => {
    // 卡片与概览这类空间受限的场景用
    expect(formatCentsCompact(800_000)).toBe('¥8k')
    expect(formatCentsCompact(100_000)).toBe('¥1k')
    expect(formatCentsCompact(99_999)).toBe('¥999.99')
    expect(formatCentsCompact(5_714)).toBe('¥57.14')
    expect(formatCentsCompact(0)).toBe('¥0.00')
  })

  it('formatPurchaseDate', () => {
    expect(formatPurchaseDate('2026-01-01')).toBe('2026年1月1日')
    expect(formatPurchaseDate('2026-12-25')).toBe('2026年12月25日')
  })

  it('platformLabel', () => {
    expect(platformLabel('jd')).toBe('京东')
    expect(platformLabel('taobao')).toBe('淘宝')
    expect(platformLabel('pinduoduo')).toBe('拼多多')
    expect(platformLabel('zhuanzhuan')).toBe('转转')
    expect(platformLabel('aihuishou')).toBe('爱回收')
    expect(platformLabel('xianyu')).toBe('闲鱼')
    expect(platformLabel('other')).toBe('其他')
    expect(platformLabel(null)).toBe('')
  })

  it('todayString 用本地年月日拼接', () => {
    expect(todayString(new Date(2026, 9, 3))).toBe('2026-10-03')
  })
})

// ---------------------------------------------------------------- 卡片金额（Phase 2H）

describe('formatCentsCard', () => {
  it('整元省略两位小数（¥399.00 → ¥399）', () => {
    expect(formatCentsCard(39900)).toBe('¥399')
    expect(formatCentsCard(26900)).toBe('¥269')
    expect(formatCentsCard(0)).toBe('¥0')
  })

  it.each([
    [99_999, '¥999.99'], [100_000, '¥1k'], [161_900, '¥1.6k'],
    [164_999, '¥1.6k'], [165_000, '¥1.7k'], [199_999, '¥2k'],
    [1_280_000, '¥12.8k'], [1_499_900, '¥15k'], [12_345_700, '¥123.5k'],
    [-161_900, '-¥1.6k'], [-165_000, '-¥1.7k'],
  ])('大额缩写 %s 分为 %s，保留一位小数并去掉尾零', (cents, expected) => {
    expect(formatCentsCard(cents)).toBe(expected)
    if (Math.abs(cents) >= 100_000) expect(formatCentsCompact(cents)).toBe(expected)
  })

  it('非整元绝不做四舍五入，仍显示两位小数', () => {
    expect(formatCentsCard(5714)).toBe('¥57.14')
  })

  it('负数（卖得比买得多）保留负号', () => {
    expect(formatCentsCard(-150000)).toBe('-¥1.5k')
    expect(formatCentsCard(-5714)).toBe('-¥57.14')
  })

  it('缩写不会改变详情与编辑的精确金额', () => {
    expect(formatCentsCard(161_949)).toBe('¥1.6k')
    expect(formatCents(161_949)).toBe('¥1,619.49')
    expect(centsToPriceInput(161_949)).toBe('1619.49')
  })
})

it('单价乘数量，总价保留原始分，附加费用仅计一次', () => {
  expect(calculateTotalCostCents(101, 5, 3)).toBe(308)
  expect(calculateTotalCostCents(101, 5, 3, true)).toBe(106)
  expect(calculateTotalCostCents(Number.MAX_SAFE_INTEGER, null, 2)).toBeNull()
})
