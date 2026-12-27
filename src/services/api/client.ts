import { translate, type TranslationMessage } from '../../i18n/index.js'
import { resizeUploadImage } from '../../utils/resizeUploadImage.js'
import { getApiBaseUrl, type ApiConnection } from '../settings.js'
import { readChatChunk } from './parseChunk.js'
import { readServerSentEvents } from './sse.js'
import type {
  ApiErrorBody,
  ChatChunk,
  ChatRequest,
  FileList,
  FileObject,
  FilePurpose,
} from './types.js'

/** 构建期注入的默认 API 地址；实际请求地址由设置里的端点决定 */
export const API_ORIGIN = __API_ORIGIN__

export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧（如等待生成超时），随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在 finish_reason 之前结束 */
  | 'interrupted'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, response.status)
}

export const request = async (url: string, init: RequestInit): Promise<Response> => {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}

/** 对话与文件接口统一使用 Bearer 鉴权 */
const authHeaders = (apiKey: string): Record<string, string> => ({
  Authorization: `Bearer ${apiKey}`,
})

/**
 * 用 GET /models 校验 API Key（不产生费用）；baseUrl 是设置页里正在编辑、还没保存的地址，传空串表示用当前生效的地址。
 * 200 不等于拿到了 API：SPA 托管会把任意路径回退成首页并返回 200 + HTML，必须判成失败，否则 Key 会被当成有效存下来。
 */
export const verifyApiKey = async (
  apiKey: string,
  baseUrl: string,
  signal?: AbortSignal
): Promise<void> => {
  const response = await request(`${baseUrl || getApiBaseUrl()}/models`, {
    method: 'GET',
    headers: authHeaders(apiKey),
    signal,
  })
  const text = await response.text()
  try {
    JSON.parse(text)
  } catch {
    throw new ApiError('protocol', { key: 'apiKeyNotJson' })
  }
}

/** POST /files 上传附件（不设过期时间）：purpose 必填且必须排在 file 之前，顺序颠倒服务端会拒绝；地址与 Key 只取传入的 connection */
export const uploadFile = async (
  connection: ApiConnection,
  file: File,
  purpose: FilePurpose,
  signal?: AbortSignal
): Promise<FileObject> => {
  const form = new FormData()
  form.append('purpose', purpose)
  // 长边超过 4096px 的图片先按比例缩，服务端会拒绝过大的图
  form.append(
    'file',
    file.type.startsWith('image/') ? await resizeUploadImage(file, signal) : file
  )
  const response = await request(`${connection.baseUrl}/files`, {
    method: 'POST',
    headers: authHeaders(connection.apiKey),
    body: form,
    signal,
  })
  return (await response.json()) as FileObject
}

export const deleteFile = async (connection: ApiConnection, fileId: string): Promise<void> => {
  await request(`${connection.baseUrl}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: authHeaders(connection.apiKey),
  })
}

/** Files 列表的查询参数：limit 1–1000（默认 1000），按 created_at 排序，after 为上一页的 last_id */
export type FileListParams = {
  limit?: number
  order?: 'asc' | 'desc'
  after?: string
  purpose?: FilePurpose
}

/** GET /files：当前 API Key 账号下的文件列表（与本地会话无关），OpenAI 兼容的分页形态 */
export const listFiles = async (
  connection: ApiConnection,
  params: FileListParams = {},
  signal?: AbortSignal
): Promise<FileList> => {
  const query = new URLSearchParams()
  query.set('limit', String(params.limit ?? 100))
  query.set('order', params.order ?? 'desc')
  if (params.purpose !== undefined) {
    query.set('purpose', params.purpose)
  }
  if (params.after !== undefined) {
    query.set('after', params.after)
  }
  const response = await request(`${connection.baseUrl}/files?${query.toString()}`, {
    method: 'GET',
    headers: authHeaders(connection.apiKey),
    signal,
  })
  const body: unknown = await response.json().catch(() => {
    throw new ApiError('protocol', { key: 'serverFilesBadResponse' })
  })
  if (typeof body !== 'object' || body === null || !Array.isArray((body as FileList).data)) {
    throw new ApiError('protocol', { key: 'serverFilesBadResponse' })
  }
  const list = body as FileList
  return {
    object: 'list',
    data: list.data.filter((item) => item !== null && typeof item.id === 'string'),
    first_id: typeof list.first_id === 'string' ? list.first_id : null,
    last_id: typeof list.last_id === 'string' ? list.last_id : null,
    has_more: list.has_more === true,
  }
}

/**
 * POST /chat/completions（续写走 /beta）：地址与 Key 取传入的 connection，一整轮对话固定用开始时的供应商。
 * 以 `data: [DONE]` 结束；保活注释与无法解析的内容不产出；中止请求时抛出 signal 的 AbortError。
 */
export async function* streamChat(
  connection: ApiConnection,
  body: ChatRequest,
  signal: AbortSignal,
  /** 末尾 assistant 带 prefix 时服务端只接受 beta 端点 */
  beta = false
): AsyncGenerator<ChatChunk> {
  const base = connection.baseUrl
  const response = await request(`${beta ? `${base}/beta` : base}/chat/completions`, {
    method: 'POST',
    headers: {
      ...authHeaders(connection.apiKey),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  })
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }
  let finished = false
  for await (const { data } of readServerSentEvents(response.body, signal)) {
    if (data.trim() === '[DONE]') {
      finished = true
      return
    }
    let payload: unknown
    try {
      payload = JSON.parse(data)
    } catch {
      continue
    }
    // 生成中途失败：错误帧带 usage，且没有 choices
    if (isErrorBody(payload)) {
      throw new ApiError('stream', payload.error.message)
    }
    const chunk = readChatChunk(payload)
    if (!chunk) {
      continue
    }
    yield chunk
    if (chunk.choices.some((choice) => choice.finish_reason !== null)) {
      finished = true
    }
  }
  if (finished) {
    return
  }
  throw new ApiError('interrupted', '')
}
