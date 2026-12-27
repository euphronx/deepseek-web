import clsx from 'clsx'
import { memo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconCheckOutline16,
  IconCopyOutline16,
  IconDownloadOutline16,
  IconEditOutline16,
  IconEllipsisOutline16,
  IconMultiSelectOutline16,
  IconPinOutline16,
  IconTrashOutline16,
  IconUnpinOutline16,
} from '../base/icons.js'
import {
  enterSelection,
  renameSession,
  selectSession,
  togglePinSession,
  toggleSelection,
} from '../../services/chat/store.js'
import { exportConversation } from '../../services/chat/backup.js'
import { copyText } from '../../utils/clipboard.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { showToast } from '../base/toastState.js'
import { closeMobileSider } from './mobileSiderState.js'
import styles from './SessionItem.module.css'

export const SessionItem = memo(function SessionItem({
  session,
  active,
  selecting,
  selected,
  entering,
  exiting,
  onDelete,
}: {
  session: SessionSummary
  active: boolean
  selecting: boolean
  selected: boolean
  /** 刚进入多选模式：勾选框做滑出动画 */
  entering: boolean
  /** 正在退出多选模式：勾选框做收起动画 */
  exiting: boolean
  onDelete: () => void
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const displayTitle = session.title || t('untitledChat')

  if (editing) {
    const finish = (title: string) => {
      setEditing(false)
      if (title.trim() && title.trim() !== displayTitle) {
        renameSession(session.id, title.trim())
      }
    }
    return (
      <input
        className={styles.renameInput}
        defaultValue={displayTitle}
        autoFocus
        onFocus={(event) => event.target.select()}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            finish(event.currentTarget.value)
          } else if (event.key === 'Escape') {
            setEditing(false)
          }
        }}
      />
    )
  }

  return (
    <div
      className={clsx(
        styles.item,
        active && !selecting && styles.active,
        selecting && styles.selecting,
        selecting && entering && styles.entering,
        selecting && exiting && styles.exiting
      )}
      onClick={() => {
        if (selecting) {
          if (toggleSelection(session.id) === 'max') {
            showToast({ key: 'sessionBatchMaxSelectToast' })
          }
          return
        }
        selectSession(session.id)
        closeMobileSider()
      }}
    >
      {selecting ? (
        <span className={styles.selectMark}>
          <span className={clsx(styles.checkbox, selected && styles.checkboxChecked)}>
            <IconCheckOutline16 />
          </span>
        </span>
      ) : null}
      <div className={styles.title}>{displayTitle}</div>
      {selecting ? null : (
        <div className={styles.action} onClick={(event) => event.stopPropagation()}>
        <Menu
          options={[
            {
              key: 'rename',
              label: t('sessionItemMenuRenameOption'),
              icon: <IconEditOutline16 />,
              onSelect: () => setEditing(true),
            },
            {
              key: 'pin',
              label: t(session.pinned ? 'sessionItemMenuUnpinOption' : 'sessionItemMenuPinOption'),
              icon: session.pinned ? <IconUnpinOutline16 /> : <IconPinOutline16 />,
              onSelect: () => togglePinSession(session.id),
            },
            {
              key: 'select',
              label: t('sessionBatchEntryButton'),
              icon: <IconMultiSelectOutline16 />,
              onSelect: () => enterSelection(session.id),
            },
            {
              key: 'copy-id',
              label: t('sessionItemMenuCopyIdOption'),
              icon: <IconCopyOutline16 />,
              onSelect: () => {
                void copyText(session.id).then((ok) =>
                  showToast({ key: ok ? 'copied' : 'copyFailed' })
                )
              },
            },
            {
              key: 'export',
              label: t('sessionItemMenuExportOption'),
              icon: <IconDownloadOutline16 />,
              onSelect: () => {
                void exportConversation(session.id).catch(() =>
                  showToast({ key: 'historyExportFailed' })
                )
              },
            },
            {
              key: 'delete',
              label: t('delete'),
              icon: <IconTrashOutline16 />,
              danger: true,
              onSelect: onDelete,
            },
          ]}
        >
          {({ toggle }) => (
            <IconButton icon={<IconEllipsisOutline16 />} aria-label={t('more')} onClick={toggle} />
          )}
        </Menu>
        </div>
      )}
    </div>
  )
})
