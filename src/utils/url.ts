/**
 * 图片地址的白名单。
 * 只放行 http(s) 与内联图片 data URL；其余协议（javascript:、file: 等）一律不渲染。
 *
 * 正文图片还有一条更严的规则，见 isBareImageUrl：地址只能是图片本身，
 * 不许在查询串、片段或用户名里夹带内容。
 */

/** 允许内联渲染的图片 MIME */
const INLINE_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif|bmp);base64,/i

/** 是否为可安全渲染的图片地址 */
export const isSafeImageUrl = (url: string): boolean => {
  const value = url.trim()
  if (!value) {
    return false
  }
  if (INLINE_IMAGE.test(value)) {
    return true
  }
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * 是否为可以真的拿去请求的图片地址（正文图片专用）。
 *
 * 在协议白名单之上再要求地址不带查询串、不带片段、不带用户名口令。
 * 图片一渲染，浏览器就会主动发请求，把地址原样送到图片所在服务器；
 * 于是 https://example.com/pixel.png?d=<对话里的内容> 这种写法等于
 * 一条自动触发的外发通道。提示词里已经禁止模型这么写，但提示词只是
 * 约定、可以被绕过，所以在这里再拦一次：不合格的地址不发起请求，
 * 由调用方降级成普通链接，点不点由用户自己决定。
 *
 * 搜索结果的缩略图不走这个判断——那是接口下发的元数据，
 * 图床地址带查询串是常态，且不是模型能改写的东西。
 */
export const isBareImageUrl = (url: string): boolean => {
  const value = url.trim()
  if (INLINE_IMAGE.test(value)) {
    // base64 字符集里不含 ? 与 #，内联图片天然满足
    return true
  }
  if (!isSafeImageUrl(value)) {
    return false
  }
  // isSafeImageUrl 已经确认过能解析，这里不会再抛
  const parsed = new URL(value)
  return (
    parsed.search === '' &&
    parsed.hash === '' &&
    parsed.username === '' &&
    parsed.password === ''
  )
}

/** 是否为可安全打开的链接；没有协议的按 https 补全后再判断 */
export const isSafeLinkUrl = (url: string): boolean => {
  const value = url.trim()
  if (!value) {
    return false
  }
  if (value.startsWith('#')) {
    return true
  }
  const normalized = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) ? value : `https://${value}`
  try {
    const parsed = new URL(normalized)
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol)
  } catch {
    return false
  }
}
