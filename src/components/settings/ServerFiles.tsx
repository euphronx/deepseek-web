import clsx from 'clsx'
import { useCallback, useEffect, useRef, useState, type UIEvent } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { classifyApiError } from '../../services/api/errors.js'
import { deleteFile, listFiles } from '../../services/api/client.js'
import type { FileObject } from '../../services/api/types.js'
import { getActiveConnection } from '../../services/settings.js'
import { formatSize } from '../../services/attachments.js'
import { formatDate } from '../../utils/format.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import settingsStyles from './Settings.module.css'
import styles from './ServerFiles.module.css'

const PAGE_SIZE = 100
/** 列表滚到离底部这么近时自动取下一页（无限滚动，不再有「加载更多」按钮） */
const LOAD_MORE_THRESHOLD = 40

/**
 * 设置 → 数据 → 服务器文件：列出当前生效 API Key 账号下的全部文件（GET /files），可以逐个删除（DELETE /files/{id}）。
 * 这只是服务器侧的列表，和本地会话无关；删掉后还引用该文件的本地对话，下次发送时按 fileIdMissing 从本地原件重新上传。
 */
export const ServerFiles = ({ disabled }: { disabled: boolean }) => {
  const t = useTranslate()
  const [files, setFiles] = useState<FileObject[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [lastId, setLastId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<FileObject | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  /** 每次重新加载自增：旧请求回来时发现序号不对就丢掉 */
  const requestRef = useRef(0)
  /** 同步的在途标记：滚动事件可能在重渲染之前连发，靠它挡住重复取同一页 */
  const loadingRef = useRef(false)

  const describeError = useCallback(
    (cause: unknown): string => {
      switch (classifyApiError(cause)) {
        case 'unauthorized':
          return t('serverFilesUnauthorized')
        case 'network':
          return t('commonNetworkErrorToast')
        case 'rateLimited':
          return t('rateLimited')
        case 'serverBusy':
          return t('completionServerBusyToast')
        default:
          return cause instanceof Error ? cause.message : String(cause)
      }
    },
    [t]
  )

  const loadPage = useCallback(
    async (after: string | undefined) => {
      const request = ++requestRef.current
      loadingRef.current = true
      setError(null)
      if (after === undefined) {
        setLoading(true)
      }
      try {
        const list = await listFiles(getActiveConnection(), {
          limit: PAGE_SIZE,
          ...(after === undefined ? {} : { after }),
        })
        if (request !== requestRef.current) {
          return
        }
        setFiles((current) =>
          after === undefined ? list.data : [...(current ?? []), ...list.data]
        )
        setHasMore(list.has_more)
        setLastId(list.last_id)
      } catch (cause) {
        if (request !== requestRef.current) {
          return
        }
        if (after === undefined) {
          setFiles(null)
        }
        setError(describeError(cause))
      } finally {
        if (request === requestRef.current) {
          loadingRef.current = false
          setLoading(false)
        }
      }
    },
    [describeError]
  )

  useEffect(() => {
    void loadPage(undefined)
    return () => {
      // 卸载后让在途请求作废
      requestRef.current += 1
    }
  }, [loadPage])

  /** 滚到列表底部自动取下一页；加载中或有未处理的错误时不再重复触发 */
  const onListScroll = (event: UIEvent<HTMLUListElement>) => {
    if (disabled || loadingRef.current || !hasMore || error !== null) {
      return
    }
    const el = event.currentTarget
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= LOAD_MORE_THRESHOLD) {
      void loadPage(lastId ?? undefined)
    }
  }

  const confirmDelete = async () => {
    if (!deleting || deletePending) {
      return
    }
    setDeletePending(true)
    setDeleteError(null)
    try {
      await deleteFile(getActiveConnection(), deleting.id)
      setFiles((current) => (current ? current.filter((file) => file.id !== deleting.id) : current))
      setDeleting(null)
    } catch (cause) {
      setDeleteError(describeError(cause))
    } finally {
      setDeletePending(false)
    }
  }

  return (
    <div className={clsx(settingsStyles.cell, styles.root)}>
      <div className={clsx(settingsStyles.row, styles.header)}>
        <div className={settingsStyles.text}>
          <div className={settingsStyles.label}>{t('serverFilesTitle')}</div>
          <div className={settingsStyles.description}>{t('serverFilesDescription')}</div>
        </div>
        <Button
          variant="outlined"
          size="m"
          className={settingsStyles.cellButton}
          disabled={disabled || loading}
          onClick={() => void loadPage(undefined)}
        >
          {t('serverFilesRefresh')}
        </Button>
      </div>

      {files === null && loading ? <div className={styles.status}>{t('serverFilesLoading')}</div> : null}
      {files === null && !loading && error !== null ? (
        <div className={clsx(styles.status, settingsStyles.error)}>
          {t('serverFilesLoadFailed', { message: error })}{' '}
          <button type="button" className={styles.link} onClick={() => void loadPage(undefined)}>
            {t('serverFilesRetry')}
          </button>
        </div>
      ) : null}
      {files !== null && files.length === 0 && !loading ? (
        <div className={styles.status}>{t('serverFilesEmpty')}</div>
      ) : null}
      {files !== null && files.length > 0 ? (
        <>
          {error !== null ? (
            <div className={clsx(styles.status, settingsStyles.error)}>
              {t('serverFilesLoadFailed', { message: error })}{' '}
              <button
                type="button"
                className={styles.link}
                onClick={() => void loadPage(lastId ?? undefined)}
              >
                {t('serverFilesRetry')}
              </button>
            </div>
          ) : null}
          <ul className={styles.list} onScroll={onListScroll}>
            {files.map((file) => (
              <li key={file.id} className={styles.file}>
                <div className={styles.fileInfo}>
                  <div className={styles.fileName} title={file.filename}>
                    {file.filename}
                  </div>
                  <div className={styles.meta}>
                    {formatSize(file.bytes)} · {formatDate(file.created_at * 1000) ?? '—'} ·{' '}
                    {file.purpose}
                  </div>
                </div>
                <Button
                  variant="dangerOutlined"
                  size="s"
                  disabled={disabled || deletePending}
                  onClick={() => {
                    setDeleteError(null)
                    setDeleting(file)
                  }}
                >
                  {t('delete')}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {deleting ? (
        <Modal
          title={t('serverFilesDeleteTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button
                variant="outlined"
                disabled={deletePending}
                onClick={() => setDeleting(null)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={() => void confirmDelete()}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          <div>{t('serverFilesDeleteDescription', { name: deleting.filename })}</div>
          {deleteError !== null ? <div className={settingsStyles.error}>{deleteError}</div> : null}
        </Modal>
      ) : null}
    </div>
  )
}
