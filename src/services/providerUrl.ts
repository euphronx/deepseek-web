/**
 * Base URL 会拼成 `${baseUrl}/chat/completions`，所以只能是干净的 http(s) 源：协议 + 主机 + 可选路径，不带查询串、片段或凭据。
 * 纯前端：地址写错时浏览器照样把请求发出去，Key 会落到别的站点上，所以格式问题必须在保存前挡掉。
 */

/** 本机地址默认补 http：本地起的兼容服务几乎都不带证书 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1'])

const isLocalHostname = (hostname: string): boolean => {
  const name = hostname.toLowerCase()
  return LOCAL_HOSTS.has(name) || name.endsWith('.localhost')
}

/** 从没有协议的地址里取出主机名，只用来判断是不是本机 */
const bareHostname = (value: string): string => {
  const hostPort = value.split('/')[0] ?? ''
  if (hostPort.startsWith('[')) {
    const end = hostPort.indexOf(']')
    return end === -1 ? hostPort.toLowerCase() : hostPort.slice(0, end + 1).toLowerCase()
  }
  const colon = hostPort.indexOf(':')
  return (colon === -1 ? hostPort : hostPort.slice(0, colon)).toLowerCase()
}

/** 误把接口路径填进 Base URL 时的结尾，请求时会再拼一次，必须去掉 */
const ENDPOINT_PATH = /\/(?:beta\/)?chat\/completions$/

/** 规范化 Base URL：无协议补 https（本机补 http），只接受 http/https，拒绝查询串与片段，去掉末尾斜杠与误填的 /chat/completions；无法规范化时返回空串 */
export const normalizeBaseUrl = (raw: string): string => {
  const value = raw.trim()
  if (!value) {
    return ''
  }
  // 显式写了非 http(s) 的协议就拒绝，不要在后面硬拼一个 https://
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(value)
  if (scheme && !['http', 'https'].includes(scheme[1].toLowerCase())) {
    return ''
  }
  const withScheme =
    scheme === null
      ? `${isLocalHostname(bareHostname(value)) ? 'http' : 'https'}://${value}`
      : value
  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    return ''
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return ''
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return ''
  }
  const path = parsed.pathname.replace(ENDPOINT_PATH, '').replace(/\/+$/, '')
  // 用 host 而不是 href，顺带丢掉地址里的用户名与口令
  return `${parsed.protocol}//${parsed.host}${path === '/' ? '' : path}`
}

/** 官方端点：https 且主机名恰好是 api.deepseek.com；子串匹配会把 api.deepseek.com.evil.example 也当成官方，进而发出它不认识的扩展字段 */
export const isOfficialBaseUrl = (baseUrl: string): boolean => {
  try {
    const parsed = new URL(baseUrl)
    return parsed.protocol === 'https:' && parsed.hostname === 'api.deepseek.com'
  } catch {
    return false
  }
}

/** 是否为明文 http 且不是本机地址：这种地址上的 Key 会在网络上裸奔 */
export const isInsecureBaseUrl = (baseUrl: string): boolean => {
  try {
    const parsed = new URL(baseUrl)
    return parsed.protocol === 'http:' && !isLocalHostname(parsed.hostname)
  } catch {
    return false
  }
}
