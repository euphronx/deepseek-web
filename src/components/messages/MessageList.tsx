import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import {
  buildMessageVersions,
  getVisibleMessages,
  type MessageVersions,
} from '../../services/chat/branches.js'
import { selectMessageVersion } from '../../services/chat/store.js'
import type { Session } from '../../services/chat/types.js'
import { closeSearchPanel } from '../search/searchPanelState.js'
import { AssistantMessage } from './AssistantMessage.js'
import { ScrollToBottomContext } from './scrollContext.js'
import { UserMessage } from './UserMessage.js'
import type { Message } from '../../services/chat/types.js'

/**
 * 会话共用可重试的附件上传失败入口，覆盖当前提问与历史消息中的附件。
 * 点击后按失败的回答重新补传附件并请求。
 */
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
import styles from './MessageList.module.css'

/** 距底部小于该值时视为在底部，流式内容增长时跟随 */
const STICKY_THRESHOLD = 40
const EMPTY_VERSIONS: MessageVersions = { ids: [], index: -1 }

export const MessageList = ({
  session,
  streaming,
  footer,
}: {
  session: Session
  streaming: boolean
  footer: React.ReactNode
}) => {
  const isMobile = useIsMobile()
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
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
  /**
   * 已经把正文顶部钉住的那条消息。一旦钉住就**停止跟随**：
   * 后续内容继续变长也不再滚动，`onScroll` 也不许把跟随状态打开
   * （官方用 shouldStop 做同一件事，否则回到底部时会被重新拉走）。
   */
  const stoppedRef = useRef<string | null>(null)
  /**
   * 钉住时记下的 scrollTop；内容继续增高时维持这个位置。
   * 用户真的滚动过之后置空，改由用户自己控制位置。
   */
  const pinnedTopRef = useRef<number | null>(null)
  /** 组件自己改 scrollTop 时置位，用来在 onScroll 里区分程序滚动与用户滚动 */
  const programmaticRef = useRef(false)
  /**
   * 跟随滚动，规则照 chat.deepseek.com：
   * 回答还没占满一屏时滚到底；一旦超过一屏，就把正文顶部对齐到容器顶部并停止跟随。
   */
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    // 已为这条回答钉住：内容再怎么长都把位置守回去，不跟随
    if (stoppedRef.current === lastMessageId) {
      if (pinnedTopRef.current !== null && el.scrollTop !== pinnedTopRef.current) {
        programmaticRef.current = true
        el.scrollTop = pinnedTopRef.current
      }
      return
    }
    // 用户上滑离开底部后不再跟随
    if (!stickyRef.current) {
      return
    }
    const bottomTarget = el.scrollHeight - el.clientHeight
    // 取最后一条回答的正文：会话里可能有多条回复，querySelector 会命中最早的那条
    const bodies = el.querySelectorAll<HTMLElement>('.ds-assistant-message-main-content')
    const body = lastRole === 'assistant' ? (bodies.item(bodies.length - 1) ?? null) : null
    if (body && lastMessageId) {
      // 正文顶部在「内容坐标系」里的位置 = 当前 scrollTop + 它相对容器顶部的偏移
      const bodyTopOffset = body.getBoundingClientRect().top - el.getBoundingClientRect().top
      const clamped = el.scrollTop + bodyTopOffset
      // 正文已经超过一屏：钉住顶部，之后不再跟随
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

  // 内容、键盘和输入框高度变化时，继续遵循当前跟随状态。
  useLayoutEffect(() => {
    const content = contentRef.current
    const scroll = scrollRef.current
    if (!content || !scroll) {
      return
    }
    const observer = new ResizeObserver(scrollToBottom)
    observer.observe(content)
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [isMobile, scrollToBottom])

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
    // 新的一轮：允许重新判断要不要钉住回答顶部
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
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICKY_THRESHOLD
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
  }, [isMobile, lastMessageId, scrollToBottom])

  const lastIndex = messages.length - 1
  const uploadRetryId = getUploadRetryId(messages, streaming)
  return (
    <ScrollToBottomContext.Provider value={scrollToBottom}>
      <div ref={isMobile ? undefined : scrollRef} className={styles.container}>
        <div ref={isMobile ? scrollRef : undefined} className={styles.scroll}>
          <div ref={contentRef} className={styles.column}>
            {messages.map((message, index) =>
              message.role === 'user' ? (
                <UserMessage
                  key={message.id}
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
                  key={message.id}
                  sessionId={session.id}
                  message={message}
                  isLast={index === lastIndex}
                  streaming={streaming && index === lastIndex}
                  busy={streaming}
                  versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                  onSelectVersion={selectVersion}
                />
              )
            )}
          </div>
        </div>
        {footer}
      </div>
    </ScrollToBottomContext.Provider>
  )
}
