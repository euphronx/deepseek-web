import clsx from 'clsx'
import {
  cloneElement,
  isValidElement,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { useIsMobile } from '../../app/viewport.js'
import { IconChevronDownOutline14 } from '../base/icons.js'
import {
  buildMessageVersions,
  getVisibleMessages,
  type MessageVersions,
} from '../../services/chat/branches.js'
import { selectMessageVersion } from '../../services/chat/store.js'
import type { Message, Session } from '../../services/chat/types.js'
import { closeSearchPanel } from '../search/searchPanelState.js'
import { AssistantMessage } from './AssistantMessage.js'
import { ScrollToBottomContext } from './scrollContext.js'
import { UserMessage } from './UserMessage.js'
import styles from './MessageList.module.css'

/** 附件补传入口：按失败的回答重新补传并请求，覆盖当前提问与历史消息中的附件 */
const getUploadRetryId = (messages: Message[], streaming: boolean) => {
  const last = messages.at(-1)
  return !streaming &&
    last?.role === 'assistant' &&
    last.status === 'error' &&
    last.error?.kind === 'upload' &&
    last.error.retryable
    ? last.id
    : null
}

/** 距底部小于该值时视为在底部，流式内容增长时跟随 */
const STICKY_THRESHOLD = 40
/** 还没量过高度的消息先按这个估算（官网 itemEstimatedSize = 140） */
const ESTIMATED_HEIGHT = 140
/** 可见区间上下各多渲染几条，滚动时不至于白屏 */
const OVERSCAN = 2
/** 离底部超过这个距离就显示「回到底部」按钮（官网是 52px） */
const JUMP_BUTTON_THRESHOLD = 52
const EMPTY_VERSIONS: MessageVersions = { ids: [], index: -1 }

/** 逐条测量消息高度：尺寸变了就报给虚拟列表（官网用 ResizeObserver 做同一件事） */
const MeasuredItem = memo(function MeasuredItem({
  index,
  messageId,
  onHeight,
  children,
}: {
  index: number
  messageId: string
  onHeight: (index: number, messageId: string, height: number) => void
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) {
      return
    }
    const report = () => onHeight(index, messageId, el.getBoundingClientRect().height)
    report()
    const observer = new ResizeObserver(report)
    observer.observe(el)
    return () => observer.disconnect()
  }, [index, messageId, onHeight])
  return (
    <div ref={ref} data-message-id={messageId}>
      {children}
    </div>
  )
})

export const MessageList = ({
  session,
  streaming,
  footer,
}: {
  session: Session
  streaming: boolean
  footer: React.ReactNode
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLDivElement>(null)
  /**
   * 滚动按钮要挂进输入区容器里（官方：按钮在输入框正上方、右缘与输入框对齐，输入框长高时跟着上移）。
   * footer 是输入区那个 div，补个 ref 当 portal 的目标；用 useMemo 保持元素身份，避免滚动时重渲染输入框。
   */
  const footerNode = useMemo(
    () =>
      isValidElement(footer)
        ? cloneElement(footer as ReactElement<{ ref?: Ref<HTMLDivElement> }>, { ref: footerRef })
        : footer,
    [footer]
  )
  const stickyRef = useRef(true)
  const scrollTopRef = useRef(0)
  const restoreScrollRef = useRef<{ messageId: string; top: number } | null>(null)
  const messages = getVisibleMessages(session)
  const [previousVersions, setPreviousVersions] = useState(() =>
    buildMessageVersions(session, new Map())
  )
  const versions = useMemo(
    () => buildMessageVersions(session, previousVersions),
    [session, previousVersions]
  )
  if (versions !== previousVersions) {
    setPreviousVersions(versions)
  }
  const lastMessageId = messages.at(-1)?.id
  const lastRole = messages.at(-1)?.role
  /** 已钉住正文顶部的消息 id；钉住后停止跟随，onScroll 也不许重新打开跟随 */
  const stoppedRef = useRef<string | null>(null)
  /** 钉住时记下的 scrollTop；用户真正滚动过之后置空，位置改由用户自己控制 */
  const pinnedTopRef = useRef<number | null>(null)
  /** 组件自己改 scrollTop 时置位，用来在 onScroll 里区分程序滚动与用户滚动 */
  const programmaticRef = useRef(false)

  /**
   * 虚拟列表（照 chat.deepseek.com）：量到的每项高度记在这里，没量过的按 ESTIMATED_HEIGHT 估。
   * 只渲染滚动位置附近的一段消息，其余用上下两个占位块撑出总高度。
   */
  const heightsRef = useRef(new Map<string, number>())
  /** 高度变化后触发一次重渲染，重算前缀和与可见区间 */
  const [, setMeasureTick] = useState(0)
  /** 当前可见区间的下标（闭区间，含 overscan）；anchor 是真正进入视口的第一条 */
  const rangeRef = useRef({ start: 0, end: -1, anchor: 0 })
  const [range, setRange] = useState({ start: 0, end: -1 })
  /** 不在底部时显示回到底部按钮 */
  const [showJump, setShowJump] = useState(false)
  /** 官方：生成中按钮外圈有旋转光晕，生成结束后淡出（400ms 后移除） */
  const [halo, setHalo] = useState<'hidden' | 'active' | 'fading'>('hidden')
  useEffect(() => {
    if (streaming) {
      setHalo('active')
      return
    }
    setHalo((state) => (state === 'active' ? 'fading' : state))
  }, [streaming])
  useEffect(() => {
    if (halo !== 'fading') {
      return
    }
    const timer = setTimeout(() => setHalo('hidden'), 400)
    return () => clearTimeout(timer)
  }, [halo])
  const lastMessageIdRef = useRef(lastMessageId)
  lastMessageIdRef.current = lastMessageId
  const countRef = useRef(messages.length)
  countRef.current = messages.length

  // 切换会话：高度表与可见区间只属于当前会话，从头来过
  const sessionIdRef = useRef(session.id)
  if (sessionIdRef.current !== session.id) {
    sessionIdRef.current = session.id
    heightsRef.current = new Map()
    rangeRef.current = { start: 0, end: -1, anchor: 0 }
    if (range.start !== 0 || range.end !== -1) {
      setRange({ start: 0, end: -1 })
    }
  }

  /**
   * 每项高度 → 前缀和。按 scrollTop 二分找起止下标，只渲染 [start, end] 这一段。
   * 官网用 Fenwick 树做同一件事；这里几千条以内，直接重算前缀和就够。
   */
  const prefix = new Array<number>(messages.length + 1)
  prefix[0] = 0
  for (let i = 0; i < messages.length; i += 1) {
    prefix[i + 1] = prefix[i] + (heightsRef.current.get(messages[i].id) ?? ESTIMATED_HEIGHT)
  }
  const prefixRef = useRef(prefix)
  prefixRef.current = prefix

  /** 按当前 scrollTop 与视口高度算出该渲染哪一段；区间没变就不触发重渲染 */
  const updateRange = useCallback(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    const totals = prefixRef.current
    const count = totals.length - 1
    let next = { start: 0, end: -1, anchor: 0 }
    if (count > 0) {
      const top = el.scrollTop
      const bottom = top + el.clientHeight
      // 二分：第一条底部越过视口顶端的消息
      let lo = 0
      let hi = count - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (totals[mid + 1] <= top) {
          lo = mid + 1
        } else {
          hi = mid
        }
      }
      let end = lo
      while (end < count - 1 && totals[end + 1] < bottom) {
        end += 1
      }
      next = {
        start: Math.max(0, lo - OVERSCAN),
        end: Math.min(count - 1, end + OVERSCAN),
        anchor: lo,
      }
    }
    const previous = rangeRef.current
    if (
      previous.start === next.start &&
      previous.end === next.end &&
      previous.anchor === next.anchor
    ) {
      return
    }
    rangeRef.current = next
    setRange({ start: next.start, end: next.end })
  }, [])

  /** 收到一项的实测高度：更新高度表，并在必要时把 scrollTop 补偿回去，别让正在读的内容跳 */
  const reportHeight = useCallback((index: number, messageId: string, height: number) => {
    if (!(height > 0)) {
      return
    }
    const heights = heightsRef.current
    const previous = heights.get(messageId)
    if (previous !== undefined && Math.abs(previous - height) < 0.5) {
      return
    }
    heights.set(messageId, height)
    const delta = height - (previous ?? ESTIMATED_HEIGHT)
    const el = scrollRef.current
    const lastIndex = countRef.current - 1
    if (stoppedRef.current === lastMessageIdRef.current && pinnedTopRef.current !== null) {
      // 钉住正文顶部时，它上方的前一条内容变高（或变矮）了：钉住的位置跟着挪
      if (index < lastIndex && delta !== 0) {
        pinnedTopRef.current += delta
        if (el && el.scrollTop !== pinnedTopRef.current) {
          programmaticRef.current = true
          el.scrollTop = Math.max(0, pinnedTopRef.current)
          scrollTopRef.current = el.scrollTop
        }
      }
    } else if (index < rangeRef.current.anchor && el && delta !== 0) {
      // 视口上方（含 overscan）的项尺寸变了：补回 scrollTop，正在读的内容不能跳
      programmaticRef.current = true
      el.scrollTop = Math.max(0, el.scrollTop + delta)
      scrollTopRef.current = el.scrollTop
    }
    setMeasureTick((tick) => tick + 1)
  }, [])

  // 每次渲染后校正可见区间（高度变化、前缀和变化、滚动都会走到这里）
  useLayoutEffect(() => {
    updateRange()
  })

  /** 跟随规则照 chat.deepseek.com：未占满一屏时滚到底，超过一屏就把正文顶部对齐容器顶部并停止跟随 */
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    // 已为这条回答钉住：内容再怎么长都把位置守回去
    if (stoppedRef.current === lastMessageId) {
      if (pinnedTopRef.current !== null && el.scrollTop !== pinnedTopRef.current) {
        programmaticRef.current = true
        el.scrollTop = pinnedTopRef.current
      }
      return
    }
    if (!stickyRef.current) {
      return
    }
    const bottomTarget = el.scrollHeight - el.clientHeight
    // 取最后一条回答的正文：会话里可能有多条回复，只渲染了窗口里这几条
    const bodies = el.querySelectorAll<HTMLElement>('.ds-assistant-message-main-content')
    const body = lastRole === 'assistant' ? (bodies.item(bodies.length - 1) ?? null) : null
    if (body && lastMessageId) {
      // 正文顶部在「内容坐标系」里的位置 = 当前 scrollTop + 它相对容器顶部的偏移
      const bodyTopOffset = body.getBoundingClientRect().top - el.getBoundingClientRect().top
      const clamped = el.scrollTop + bodyTopOffset
      if (bodyTopOffset >= -1 && Number.isFinite(clamped) && clamped < bottomTarget - 1) {
        const top = Math.max(clamped, 0)
        el.scrollTop = top
        scrollTopRef.current = el.scrollTop
        stoppedRef.current = lastMessageId
        pinnedTopRef.current = el.scrollTop
        stickyRef.current = false
        return
      }
    }
    el.scrollTop = el.scrollHeight
    scrollTopRef.current = el.scrollTop
  }, [lastMessageId, lastRole])

  useLayoutEffect(() => {
    const content = contentRef.current
    const scroll = scrollRef.current
    if (!content || !scroll) {
      return
    }
    const observer = new ResizeObserver(() => {
      scrollToBottom()
      // 视口高度变了（比如旋转屏幕、改窗口大小），可见区间也要重算
      updateRange()
    })
    observer.observe(content)
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [isMobile, scrollToBottom, updateRange])

  // 切换版本后将选择器留在原位置，避免回答长短变化导致操作区跳出视口。
  useLayoutEffect(() => {
    const anchor = restoreScrollRef.current
    const scroll = scrollRef.current
    if (anchor && scroll) {
      const switcher = scroll.querySelector<HTMLElement>(
        `[data-message-version="${CSS.escape(anchor.messageId)}"]`
      )
      if (switcher) {
        scroll.scrollTop += switcher.getBoundingClientRect().top - anchor.top
      }
      restoreScrollRef.current = null
      return
    }
    stickyRef.current = true
    stoppedRef.current = null
    pinnedTopRef.current = null
    scrollToBottom()
  }, [session.id, lastMessageId, scrollToBottom])

  useEffect(closeSearchPanel, [session.id, lastMessageId])

  const selectVersion = useCallback(
    (messageId: string, anchorTop: number) => {
      if (streaming) {
        return
      }
      restoreScrollRef.current = { messageId, top: anchorTop }
      stickyRef.current = false
      closeSearchPanel()
      selectMessageVersion(session.id, messageId)
    },
    [session.id, streaming]
  )

  /** 回到底部并恢复跟随后续输出（官方右下角箭头的行为） */
  const jumpToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    stickyRef.current = true
    stoppedRef.current = null
    pinnedTopRef.current = null
    const target = el.scrollHeight
    if (el.scrollTop !== target) {
      programmaticRef.current = true
      el.scrollTop = target
      scrollTopRef.current = el.scrollTop
    }
    setShowJump(false)
  }, [])

  // 跨移动端断点时切换滚动层，并保持输入框及当前阅读位置。
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    if (stickyRef.current) {
      scrollToBottom()
    } else {
      el.scrollTop = scrollTopRef.current
    }
    const onScroll = () => {
      updateRange()
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight
      const nearBottom = distance < STICKY_THRESHOLD
      setShowJump(distance >= JUMP_BUTTON_THRESHOLD)
      // 组件自己设的 scrollTop 不算用户滚动，直接忽略
      if (programmaticRef.current) {
        programmaticRef.current = false
        scrollTopRef.current = el.scrollTop
        return
      }
      // 用户真的滚动了：放弃「钉住位置」，位置从此由用户自己控制
      if (pinnedTopRef.current !== null) {
        pinnedTopRef.current = null
      }
      // 已经为这一条回答钉住顶部：滚动状态不再翻转，否则下一帧又会被拉到底
      if (stoppedRef.current !== null && stoppedRef.current === lastMessageId) {
        scrollTopRef.current = el.scrollTop
        return
      }
      // 仅在用户向上滚动时停止跟随底部，布局或内容增高时保持跟随状态。
      if (nearBottom) {
        stickyRef.current = true
      } else if (el.scrollTop < scrollTopRef.current) {
        stickyRef.current = false
      }
      scrollTopRef.current = el.scrollTop
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [isMobile, lastMessageId, scrollToBottom, updateRange])

  const lastIndex = messages.length - 1
  const uploadRetryId = getUploadRetryId(messages, streaming)
  const visible =
    range.end >= range.start ? messages.slice(range.start, range.end + 1) : []
  const topSpace = prefix[range.start] ?? 0
  const bottomSpace = (prefix[messages.length] ?? 0) - (prefix[range.end + 1] ?? 0)
  return (
    <ScrollToBottomContext.Provider value={scrollToBottom}>
      <div className={styles.root}>
        <div ref={isMobile ? undefined : scrollRef} className={styles.container}>
          <div ref={isMobile ? scrollRef : undefined} className={styles.scroll}>
            <div ref={contentRef} className={styles.column}>
              <div style={{ height: topSpace }} aria-hidden />
              {visible.map((message, offset) => {
                const index = range.start + offset
                return (
                  <MeasuredItem
                    key={message.id}
                    index={index}
                    messageId={message.id}
                    onHeight={reportHeight}
                  >
                    {message.role === 'user' ? (
                      <UserMessage
                        sessionId={session.id}
                        message={message}
                        retryUploadId={uploadRetryId}
                        isFirst={index === 0}
                        isLast={index === lastIndex || index === lastIndex - 1}
                        busy={streaming}
                        versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                        onSelectVersion={selectVersion}
                      />
                    ) : (
                      <AssistantMessage
                        sessionId={session.id}
                        message={message}
                        isLast={index === lastIndex}
                        streaming={streaming && index === lastIndex}
                        busy={streaming}
                        versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                        onSelectVersion={selectVersion}
                      />
                    )}
                  </MeasuredItem>
                )
              })}
              <div style={{ height: bottomSpace }} aria-hidden />
            </div>
          </div>
          {footerNode}
        </div>
        {showJump && footerRef.current
          ? createPortal(
              <div
                className={clsx(
                  styles.jumpBottom,
                  halo !== 'hidden' && styles.jumpHalo,
                  halo === 'fading' && styles.jumpHaloFade
                )}
              >
                <button
                  type="button"
                  className={styles.jumpButton}
                  aria-label={t('scrollToBottomButton')}
                  title={t('scrollToBottomButton')}
                  onClick={jumpToBottom}
                >
                  <IconChevronDownOutline14 />
                </button>
              </div>,
              footerRef.current
            )
          : null}
      </div>
    </ScrollToBottomContext.Provider>
  )
}
