import { Fragment, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import type { MessageUsage } from '../../services/api/types.js'
import type { ModelPricing } from '../../services/settings.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconButton } from '../base/IconButton.js'
import { IconUsageOutline16 } from '../base/icons.js'
import styles from './UsageBreakdown.module.css'

const formatCount = (value: number) => value.toLocaleString('en-US')

/** 金额：小额多给几位小数，避免显示成 0 */
const formatMoney = (value: number, currency?: string) => {
  const symbol = currency === 'USD' ? '$' : '¥'
  const abs = Math.abs(value)
  const digits = abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6
  return `${symbol}${value.toFixed(digits)}`
}

/** 单价原样显示（0.04 / 2 / 8 这类小数） */
const formatPrice = (value: number) => String(Number(value.toFixed(6)))

/**
 * 用量弹层，照官方 messageUsageBreakdown 的结构：
 * 每个类别一项（输入命中 / 输入未命中 / 输出），每项三行「单价 / 用量 / 金额」；
 * 底部是上下文用量（已用 / 窗口）和进度条，对应官方的 footer.progress。
 */
export const UsageBreakdown = ({
  usage,
  pricing,
  contextWindow,
}: {
  usage: MessageUsage
  pricing?: ModelPricing
  contextWindow?: number
}) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { side: 'top', align: 'end', offset: 6 }
  )
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false))
  const symbol = pricing?.currency === 'USD' ? '$' : '¥'
  const rawTotal = pricing
    ? (usage.cache_read_input_tokens * pricing.cacheHitInput +
        usage.input_tokens * pricing.cacheMissInput +
        usage.output_tokens * pricing.output) /
      1_000_000
    : undefined
  // 存下来的 cost 带着当时的高峰/空闲倍率（空闲半价），用同一倍率把金额分摊回各类别
  const factor =
    rawTotal !== undefined && rawTotal > 0 && usage.cost !== undefined
      ? usage.cost / rawTotal
      : undefined
  const sections = [
    {
      key: 'inputHit',
      title: t('messageUsageInputHit'),
      tokens: usage.cache_read_input_tokens,
      price: pricing?.cacheHitInput,
    },
    {
      key: 'inputMiss',
      title: t('messageUsageInputMiss'),
      tokens: usage.input_tokens,
      price: pricing?.cacheMissInput,
    },
    {
      key: 'output',
      title: t('messageUsageOutput'),
      tokens: usage.output_tokens,
      price: pricing?.output,
    },
  ]
  const contextUsed =
    usage.input_tokens +
    usage.cache_creation_input_tokens +
    usage.cache_read_input_tokens +
    usage.output_tokens
  const contextPercent =
    contextWindow !== undefined && contextWindow > 0
      ? Math.min(100, (contextUsed / contextWindow) * 100)
      : undefined
  return (
    <>
      <span ref={anchorRef} className={styles.anchor}>
        <IconButton
          icon={<IconUsageOutline16 />}
          aria-label={t('messageUsageTitle')}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        />
      </span>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.panel}
              role="dialog"
              aria-label={t('messageUsageTitle')}
              style={position ?? undefined}
            >
              <div className={styles.title}>{t('messageUsageTitle')}</div>
              {usage.cost !== undefined && usage.currency ? (
                <div className={styles.total}>
                  <span>{t('messageUsageTotal')}</span>
                  <span>{formatMoney(usage.cost, usage.currency)}</span>
                </div>
              ) : null}
              <div className={styles.sections}>
                {sections.map((section) => {
                  const amount =
                    section.price !== undefined && factor !== undefined
                      ? (section.tokens * section.price * factor) / 1_000_000
                      : undefined
                  return (
                    <div key={section.key} className={styles.section}>
                      <div className={styles.sectionTitle}>{section.title}</div>
                      <dl className={styles.rows}>
                        {section.price !== undefined ? (
                          <Fragment>
                            <dt>{t('messageUsageUnitPrice')}</dt>
                            <dd>
                              {symbol}
                              {formatPrice(section.price)} / {t('messageUsagePerMillion')}
                            </dd>
                          </Fragment>
                        ) : null}
                        <dt>{t('messageUsageQuantity')}</dt>
                        <dd>{formatCount(section.tokens)} tokens</dd>
                        {amount !== undefined ? (
                          <Fragment>
                            <dt>{t('messageUsageAmount')}</dt>
                            <dd>{formatMoney(amount, pricing?.currency)}</dd>
                          </Fragment>
                        ) : null}
                      </dl>
                    </div>
                  )
                })}
              </div>
              {contextPercent !== undefined && contextWindow !== undefined ? (
                <div className={styles.context}>
                  <div
                    className={styles.progress}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Number(contextPercent.toFixed(2))}
                  >
                    <span
                      className={styles.progressFill}
                      style={{ width: `${contextPercent}%` }}
                    />
                  </div>
                  <span>
                    {t('messageUsageContext', {
                      used: formatCount(contextUsed),
                      limit: formatCount(contextWindow),
                      percent:
                        contextPercent < 1
                          ? contextPercent.toFixed(2)
                          : contextPercent.toFixed(1),
                    })}
                  </span>
                </div>
              ) : null}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
