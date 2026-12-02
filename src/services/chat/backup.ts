import { formatDate } from '../../utils/format.js'
import { downloadBlob } from '../../utils/download.js'
import * as db from './db.js'
import type { ImportProgressCallback } from './history/importArchive.js'
import { mergeHistory, replaceHistory, useChatStore } from './store.js'
import type { Session } from './types.js'

export { BackupError } from './history/errors.js'

// 导入、导出与全部删除串行处理，避免读取归档时数据被清空或两个替换事务交错。
let backupQueue: Promise<unknown> = Promise.resolve()

const enqueueBackup = <T>(run: () => Promise<T>): Promise<T> => {
  const task = backupQueue.then(run)
  backupQueue = task.catch(() => {})
  return task
}

const backupFileName = (date: Date) => `deepseek_data-${formatDate(date)}.zip`
const chatFileName = (date: Date) => `deepseek_chat-${formatDate(date)}.zip`

/** 导出为历史会话导出格式的 ZIP，可再次导入；传了 ids 就只导出这些会话（含各自的图片），否则导出全部 */
export const exportHistory = (ids?: string[]): Promise<{ name: string; blob: Blob }> =>
  enqueueBackup(async () => {
    // 列表和已加载内容保留导出开始时的快照；未打开的会话逐条读取，不填满详情缓存。
    const { sessions, sessionCache } = useChatStore.getState()
    const list = ids === undefined ? sessions : sessions.filter((item) => ids.includes(item.id))
    if (list.length === 0) {
      throw new Error('nothing to export')
    }
    async function* readSessions(): AsyncGenerator<Session> {
      for (const summary of list) {
        const session = Object.hasOwn(sessionCache, summary.id)
          ? sessionCache[summary.id]
          : await db.loadSession(summary.id)
        if (!session) {
          throw new Error(`History session disappeared during export: ${summary.id}`)
        }
        // 详情读取期间可能重命名，归档标题与开始时的列表保持一致。
        yield { ...session, ...summary }
      }
    }
    const { exportArchive } = await import('./history/exportArchive.js')
    const now = new Date()
    const blob = await exportArchive(readSessions())
    return { name: ids?.length === 1 ? chatFileName(now) : backupFileName(now), blob }
  })

/** 导出单个会话：同格式 ZIP，只含这个会话和它自己的附件 */
export const exportConversation = async (sessionId: string): Promise<void> => {
  const { name, blob } = await exportHistory([sessionId])
  downloadBlob(blob, name)
}

/** 导入历史对话：默认按会话 id 合并（同 id 替换、其余保留），overwrite 为 true 时整库替换；先检查 ZIP 格式与版本，校验失败时保留正在生成的回答 */
export const importHistory = (
  file: File,
  options: { overwrite?: boolean; onProgress?: ImportProgressCallback } = {}
): Promise<number> =>
  enqueueBackup(async () => {
    const { checkArchiveFormat, importArchive } = await import('./history/importArchive.js')
    await checkArchiveFormat(file)
    return options.overwrite
      ? replaceHistory(() => importArchive(file, options.onProgress))
      : mergeHistory(() => importArchive(file, options.onProgress))
  })

/** 确认删除后调用：以空历史原子替换全部本地会话与附件，保留 API Key 和其他设置。 */
export const clearHistory = (): Promise<void> =>
  enqueueBackup(async () => {
    await replaceHistory(async () => {})
  })
