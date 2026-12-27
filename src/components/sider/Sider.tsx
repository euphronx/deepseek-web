import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconCloseOutline16,
  IconPanelLeftOutline16,
  IconPinOutline16,
  IconSettingsOutline16,
  IconSidebarSearchOutline16,
  IconTrashOutline16,
  IconUnpinOutline16,
  NewChatIcon,
} from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import * as db from '../../services/chat/db.js'
import { filterSessions, groupSessions } from '../../services/chat/sessionGroups.js'
import {
  exitSelection,
  newChat,
  removeSession,
  togglePinSession,
  useChatStore,
} from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { BrandLogo } from '../base/BrandLogo.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { Tooltip } from '../base/Tooltip.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import styles from './Sider.module.css'

/**
 * 官方的显隐过渡（bw）：值变成 false 后再保留 200ms，让离场动画播完再卸载。
 * 进入时立即显示。
 */
const usePresence = (show: boolean) => {
  const [visible, setVisible] = useState(show)
  useEffect(() => {
    if (show) {
      setVisible(true)
      return
    }
    if (!visible) {
      return
    }
    const timer = setTimeout(() => setVisible(false), 200)
    return () => clearTimeout(timer)
  }, [show, visible])
  return visible || show
}

/** 换位显示的槽位：进场淡入、离场淡出，两槽用 grid 叠在同一格（官方 f0 / ED / H7，0.2s ease-in-out） */
const FadeSlot = ({ show, children }: { show: boolean; children: ReactNode }) => {
  const visible = usePresence(show)
  if (!visible) {
    return null
  }
  return (
    <div className={clsx(styles.fadeSlot, show ? styles.fadeIn : styles.fadeOut)}>{children}</div>
  )
}

export const Sider = ({ mobile = false }: { mobile?: boolean }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const [now, setNow] = useState(Date.now)
  const [searchOpen, setSearchOpen] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [bodyIndex, setBodyIndex] = useState<ReadonlyMap<string, string>>(new Map())
  const searchRef = useRef<HTMLInputElement>(null)
  const visible = useMemo(
    () => filterSessions(sessions, keyword, bodyIndex),
    [sessions, keyword, bodyIndex]
  )
  const groups = useMemo(() => groupSessions(visible, now, t), [visible, now, t])
  const [deleting, setDeleting] = useState<SessionSummary | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const selection = useChatStore((state) => state.selection)
  const selecting = selection !== null
  /** 官方：多选态切换时勾选框做 200ms 宽度 + 透明度动画，退出时保留离场状态 */
  const selectingVisible = usePresence(selecting)
  const [entering, setEntering] = useState(false)
  useEffect(() => {
    if (!selecting) {
      setEntering(false)
      return
    }
    setEntering(true)
    const timer = setTimeout(() => setEntering(false), 200)
    return () => clearTimeout(timer)
  }, [selecting])
  const exiting = selectingVisible && !selecting
  const selectedSessions = useMemo(
    () => (selection ? sessions.filter((session) => selection.has(session.id)) : []),
    [selection, sessions]
  )
  const selectedCount = selectedSessions.length
  const allSelectedPinned =
    selectedCount > 0 && selectedSessions.every((session) => session.pinned === true)
  const pinnedSelectedCount = selectedSessions.filter((session) => session.pinned).length
  const pinnedCount = sessions.filter((session) => session.pinned).length
  /** 官方的批量置顶门限：选中里还有没置顶的、且置顶后会超过 99 个 → 禁用并提示上限 */
  const pinLimitBlocked = !allSelectedPinned && selectedCount - pinnedSelectedCount > 99 - pinnedCount
  const [batchAction, setBatchAction] = useState<'pin' | 'unpin' | 'delete' | null>(null)
  const [batchPending, setBatchPending] = useState(false)

  // 多选模式按 Esc 退出；批量确认弹窗开着时不动选择
  useEffect(() => {
    if (!selecting) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !batchAction && !batchPending) {
        exitSelection()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selecting, batchAction, batchPending])

  // 第一次打开搜索时才读取全部会话正文：消息平时只在打开会话时载入内存
  useEffect(() => {
    if (!searchOpen) {
      return
    }
    let cancelled = false
    void db.loadSearchIndex().then((entries) => {
      if (!cancelled) {
        setBodyIndex(new Map(entries.map((entry) => [entry.id, entry.text])))
      }
    })
    return () => {
      cancelled = true
    }
  }, [searchOpen])

  // 打开搜索时聚焦输入框；关闭时清空关键词，回到完整列表
  useEffect(() => {
    if (searchOpen) {
      searchRef.current?.focus()
    } else {
      setKeyword('')
    }
  }, [searchOpen])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  /** 确认批量操作：置顶 / 取消置顶只改列表元数据，删除逐个走现有 removeSession */
  const runBatch = async () => {
    if (!batchAction || batchPending) {
      return
    }
    if (batchAction === 'delete') {
      setBatchPending(true)
      showToast({ key: 'sessionBatchDeletingToast' })
      let deleted = 0
      for (const session of selectedSessions) {
        if (await removeSession(session.id)) {
          deleted += 1
        }
      }
      setBatchPending(false)
      setBatchAction(null)
      exitSelection()
      showToast(
        deleted > 0
          ? {
              key:
                deleted === 1
                  ? 'sessionBatchDeleteSuccessToastOne'
                  : 'sessionBatchDeleteSuccessToast',
              params: { count: deleted },
            }
          : { key: 'selectedSessionDeletedToast', type: 'error' }
      )
      return
    }
    const pin = batchAction === 'pin'
    // 只动方向不一致的会话：已置顶的再点置顶不能把它取消掉
    const targets = selectedSessions.filter((session) => Boolean(session.pinned) !== pin)
    if (pin && targets.length > 0) {
      const pinned = sessions.filter((session) => session.pinned).length
      if (pinned + targets.length > 99) {
        showToast({ key: 'sessionBatchPinLimitToast', type: 'error' })
        setBatchAction(null)
        return
      }
    }
    for (const session of targets) {
      togglePinSession(session.id)
    }
    setBatchAction(null)
    exitSelection()
    if (targets.length > 0) {
      const key = pin
        ? targets.length === 1
          ? 'sessionBatchPinSuccessToastOne'
          : 'sessionBatchPinSuccessToast'
        : targets.length === 1
          ? 'sessionBatchUnpinSuccessToastOne'
          : 'sessionBatchUnpinSuccessToast'
      showToast({ key, params: { count: targets.length } })
    }
  }

  const batchCount = selectedSessions.length
  const batchTitle =
    batchAction === 'delete'
      ? t(
          batchCount === 1 ? 'sessionBatchDeleteAlertTitleOne' : 'sessionBatchDeleteAlertTitle',
          { count: batchCount }
        )
      : batchAction === 'pin'
        ? t(batchCount === 1 ? 'sessionBatchPinAlertOne' : 'sessionBatchPinAlert', {
            count: batchCount,
          })
        : batchAction === 'unpin'
          ? t(batchCount === 1 ? 'sessionBatchUnpinAlertOne' : 'sessionBatchUnpinAlert', {
              count: batchCount,
            })
          : ''

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.top}>
        <div className={styles.appName}>
          <BrandLogo className={styles.brand} role="img" aria-label={t('appName')} />
        </div>
        {selecting ? null : (
          <div className={styles.topActions}>
            <IconButton
              size="m"
              icon={<IconSidebarSearchOutline16 />}
              tooltip={t('sessionSearchPlaceholder')}
              tooltipPlacement="bottom"
              aria-expanded={searchOpen}
              onClick={() => setSearchOpen((open) => !open)}
            />
            <IconButton
              size="m"
              icon={<IconPanelLeftOutline16 />}
              tooltip={t('collapseSiderbarButton')}
              tooltipPlacement="bottom"
              onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
            />
          </div>
        )}
      </div>
      {searchOpen && !selecting ? (
        <div className={styles.search}>
          <IconSidebarSearchOutline16 />
          <input
            ref={searchRef}
            className={styles.searchInput}
            value={keyword}
            placeholder={t('sessionSearchPlaceholder')}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setSearchOpen(false)
              }
            }}
          />
        </div>
      ) : null}
      <div className={styles.swapSlots}>
        <FadeSlot show={!selecting}>
          <button
            type="button"
            className={styles.newChat}
            onClick={() => {
              newChat()
              closeMobileSider()
            }}
          >
            <span className={styles.newChatIcon}>
              <NewChatIcon />
            </span>
            {t('newChat')}
          </button>
        </FadeSlot>
        <FadeSlot show={selecting}>
          <div className={styles.selectHeader}>
            <span className={styles.selectTitle}>
              {selectedCount > 0
                ? t(
                    selectedCount === 1
                      ? 'sessionBatchSelectedCountOne'
                      : 'sessionBatchSelectedCount',
                    { count: selectedCount }
                  )
                : t('sessionBatchSelectChatTitle')}
            </span>
            <Tooltip content={t('exitMultiSelect')} placement="top">
              <button
                type="button"
                className={styles.selectClose}
                aria-label={t('sessionBatchSelectCloseButtonAriaLabel')}
                aria-keyshortcuts="Escape"
                onClick={exitSelection}
              >
                <IconCloseOutline16 />
              </button>
            </Tooltip>
          </div>
        </FadeSlot>
      </div>
      <div className={styles.listWrap}>
        <div className={styles.list}>
          {groups.length === 0 && keyword ? (
            <div className={styles.empty}>{t('sessionSearchEmpty')}</div>
          ) : null}
          {groups.map((group) => (
            <div key={group.key} className={styles.section}>
              <div className={styles.sectionHeader}>{group.label}</div>
              {group.sessions.map((session) => (
                <SessionItem
                  key={session.id}
                  session={session}
                  active={session.id === activeId}
                  selecting={selectingVisible}
                  selected={selection?.has(session.id) ?? false}
                  entering={entering}
                  exiting={exiting}
                  onDelete={() => setDeleting(session)}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className={clsx(styles.swapSlots, styles.swapBottom)}>
        <FadeSlot show={!selecting}>
          <button
            type="button"
            className={styles.settings}
            onClick={() => openSettings('general')}
          >
            <span className={styles.settingsIcon}>
              <IconSettingsOutline16 />
            </span>
            <span className={styles.settingsLabel}>{t('settings')}</span>
          </button>
        </FadeSlot>
        <FadeSlot show={selecting}>
          <div className={styles.batchBar}>
            <div className={styles.batchAction}>
              {pinLimitBlocked ? (
                <Tooltip content={t('sessionBatchPinLimitToast')} placement="top">
                  <button type="button" className={styles.batchButton} disabled>
                    <IconPinOutline16 />
                    {t('sessionItemMenuPinOption')}
                  </button>
                </Tooltip>
              ) : (
                <button
                  type="button"
                  className={styles.batchButton}
                  disabled={selectedCount === 0 || batchPending}
                  onClick={() => {
                    if (selectedCount === 0) {
                      showToast({ key: 'selectedChatEmpty' })
                      return
                    }
                    setBatchAction(allSelectedPinned ? 'unpin' : 'pin')
                  }}
                >
                  {allSelectedPinned ? <IconUnpinOutline16 /> : <IconPinOutline16 />}
                  {t(allSelectedPinned ? 'sessionItemMenuUnpinOption' : 'sessionItemMenuPinOption')}
                </button>
              )}
            </div>
            <div className={styles.batchSeparator} />
            <div className={styles.batchAction}>
              <button
                type="button"
                className={clsx(styles.batchButton, styles.batchDanger)}
                disabled={selectedCount === 0 || batchPending}
                onClick={() => setBatchAction('delete')}
              >
                <IconTrashOutline16 />
                {t('delete')}
              </button>
            </div>
          </div>
        </FadeSlot>
      </div>
      {deleting ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={async () => {
                  setDeletePending(true)
                  try {
                    if (await removeSession(deleting.id)) {
                      setDeleting(null)
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('deleteSessionWithFilesDescription')}
        </Modal>
      ) : null}
      {batchAction ? (
        <Modal
          title={batchTitle}
          onClose={() => {
            if (!batchPending) {
              setBatchAction(null)
            }
          }}
          footer={
            <>
              <Button
                variant="outlined"
                disabled={batchPending}
                onClick={() => setBatchAction(null)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant={batchAction === 'delete' ? 'danger' : 'primary'}
                disabled={batchPending}
                onClick={() => void runBatch()}
              >
                {batchAction === 'delete'
                  ? t('delete')
                  : batchAction === 'pin'
                    ? t('sessionItemMenuPinOption')
                    : t('sessionItemMenuUnpinOption')}
              </Button>
            </>
          }
        >
          {batchAction === 'delete' ? t('deleteSessionWithFilesDescription') : null}
        </Modal>
      ) : null}
    </div>
  )
}

/** 移动端抽屉：浮在页面上方，点空白区域关闭。 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  if (!open) {
    return null
  }
  return (
    <>
      <div className={styles.drawerMask} onClick={closeMobileSider} />
      <div className={styles.drawer}>
        <Sider mobile />
      </div>
    </>
  )
}
