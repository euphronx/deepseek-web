import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { IconCopyOutline16, IconRightUpOutline14 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { copyText } from '../../utils/clipboard.js'
import styles from './CanvasArtifact.module.css'

/** 产物把自身高度报给父页面时用的消息标记 */
const HEIGHT_MESSAGE = 'dsh-canvas-height'
/** 自动高度的上下限：太矮看不清，太高会把整页撑开 */
const MIN_HEIGHT = 120
const MAX_HEIGHT = 1200

/** 上报脚本：用 postMessage 把文档高度告诉父页面；父页面只取数字并按上下限钳制，不执行消息里的任何内容 */
const HEIGHT_SCRIPT = `<script>
(function () {
  var last = 0;
  function report() {
    var h = Math.max(
      document.documentElement.scrollHeight,
      document.body ? document.body.scrollHeight : 0
    );
    if (h !== last) {
      last = h;
      parent.postMessage({ type: '${HEIGHT_MESSAGE}', height: h }, '*');
    }
  }
  requestAnimationFrame(report);
  window.addEventListener('load', report);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(report).observe(document.documentElement);
  }
  window.addEventListener('resize', report);
})();
</script>`

/** CSP meta 只有出现在 head 里才生效 */
const CSP_META = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'">`

/** 补齐成完整文档并注入 CSP 与上报脚本；doctype 必须留在最前面，它前面出现任何元素都会退化成怪异模式 */
const toSandboxDocument = (html: string): string => {
  const doctypeMatch = /^<!doctype[^>]*>/i.exec(html)
  const doctype = doctypeMatch ? doctypeMatch[0] : '<!doctype html>'
  const rest = doctypeMatch ? html.slice(doctypeMatch[0].length) : html
  const head = /<head[^>]*>/i.exec(rest)
  if (head) {
    const at = head.index + head[0].length
    return `${doctype}${rest.slice(0, at)}${CSP_META}${rest.slice(at)}${HEIGHT_SCRIPT}`
  }
  if (/<html[^>]*>/i.test(rest)) {
    const injected = rest.replace(/<html[^>]*>/i, (tag) => `${tag}<head>${CSP_META}</head>`)
    return `${doctype}${injected}${HEIGHT_SCRIPT}`
  }
  return `${doctype}<html><head>${CSP_META}</head><body>${rest}${HEIGHT_SCRIPT}</body></html>`
}

/**
 * 安全边界靠 iframe sandbox，不靠内容审查：只给 allow-scripts，绝不同时给 allow-same-origin——两者合起来等于没有沙箱。
 * 流式生成期间不渲染 iframe：srcdoc 每次变化都会重建文档，边生成边重建会一直闪。
 */
export const CanvasArtifact = memo(function CanvasArtifact({
  code,
  loading,
}: {
  code: string
  loading: boolean
}) {
  const t = useTranslate()
  const html = useMemo(() => code.trim(), [code])
  const sandboxed = useMemo(() => toSandboxDocument(html), [html])
  const empty = html.length === 0
  /** 产物上报的内容高度；拿到之前先用下限占位 */
  const [height, setHeight] = useState(MIN_HEIGHT)
  const frameRef = useRef<HTMLIFrameElement>(null)

  // 只接受来自本 iframe、形如 {type, height:number} 的消息，数值按上下限钳制
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) {
        return
      }
      const data = event.data as { type?: unknown; height?: unknown } | null
      if (!data || data.type !== HEIGHT_MESSAGE || typeof data.height !== 'number') {
        return
      }
      if (!Number.isFinite(data.height)) {
        return
      }
      setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(data.height))))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  if (loading) {
    return (
      <div className={styles.status} role="status">
        {t('canvasGenerating')}
      </div>
    )
  }

  if (empty) {
    return (
      <div className={styles.status} role="status">
        {t('canvasEmpty')}
      </div>
    )
  }

  const copyHtml = async () => {
    if (!(await copyText(html))) {
      showToast({ key: 'copyFailed' })
      return
    }
    showToast({ key: 'copied' })
  }

  /**
   * 不能把产物直接写进新标签：about:blank 与 blob: 都和本站同源，产物脚本能读到 localStorage 里的 API Key。
   * 改为写一张自己的包装页（一行样式 + 沙箱 iframe），产物在不透明源里拿不到包装页的任何数据。
   */
  const openFullscreen = () => {
    const view = window.open('about:blank', '_blank')
    if (!view) {
      showToast({ key: 'canvasPopupBlocked' })
      return
    }
    view.document.write(
      '<!doctype html><meta charset="utf-8"><title>canvas</title>' +
        '<style>html,body{margin:0;height:100%;background:#0e1016}' +
        'iframe{border:0;display:block;width:100%;height:100%}</style>' +
        '<body><iframe sandbox="allow-scripts allow-popups"></iframe></body>'
    )
    view.document.close()
    const frame = view.document.querySelector('iframe')
    if (frame) {
      frame.srcdoc = sandboxed
    }
  }

  return (
    <div className={styles.wrapper}>
      <iframe
        ref={frameRef}
        className={styles.frame}
        title={t('canvasPreview')}
        // 关键：不要加 allow-same-origin
        sandbox="allow-scripts allow-popups"
        srcDoc={sandboxed}
        referrerPolicy="no-referrer"
        loading="lazy"
        // 高度由产物上报后设置，避免内部滚动条
        style={{ height: `${height}px` }}
      />
      <div className={styles.bar}>
        <button type="button" className={styles.action} onClick={() => void copyHtml()}>
          <IconCopyOutline16 />
          <span>{t('canvasCopyHtml')}</span>
        </button>
        <button type="button" className={styles.action} onClick={openFullscreen}>
          <IconRightUpOutline14 />
          <span>{t('canvasOpenExternal')}</span>
        </button>
      </div>
    </div>
  )
})
