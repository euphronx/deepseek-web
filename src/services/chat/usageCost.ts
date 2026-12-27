import type { MessageUsage } from '../api/types.js'
import type { ModelPricing } from '../settings.js'

/**
 * 官方计费时段（北京时间）：周一至周五 9:00–12:00、14:00–18:00 为高峰，其余时间（含周末）按空闲价。
 * 法定节假日不单独建表，只按星期与时刻近似。
 */
export const isPeakTime = (at: number): boolean => {
  // 北京时间固定 UTC+8，没有夏令时
  const beijing = new Date(at + 8 * 60 * 60 * 1000)
  const day = beijing.getUTCDay()
  if (day === 0 || day === 6) {
    return false
  }
  const hour = beijing.getUTCHours()
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)
}

/** 按模型单价算一条回复的花费：高峰原价，空闲时段减半（每百万 token 单价） */
export const usageCost = (usage: MessageUsage, pricing: ModelPricing, at: number): number => {
  const amount =
    (usage.cache_read_input_tokens * pricing.cacheHitInput +
      usage.input_tokens * pricing.cacheMissInput +
      usage.output_tokens * pricing.output) /
    1_000_000
  return isPeakTime(at) ? amount : amount / 2
}
