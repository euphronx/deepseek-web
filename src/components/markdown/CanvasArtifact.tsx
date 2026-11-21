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

/**
 * 往产物里注入一段上报脚本，把文档高度用 postMessage 告诉父页面。
 *
 * 产物在沙箱里是不透明源，父页面读不到它的 DOM，只能让它自己报。
 * 父页面收到后只取数字并按上下限钳制，不执行消息里的任何内容。
 * 用 ResizeObserver 跟踪后续变化（图片加载、脚本改内容都会触发）。
 */
const withHeightReporter = (html: string): string => {
  const script = `<script>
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
  // CSP meta 必须最先出现，上报脚本放在文档末尾
  const head = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'">`
  return `${head}${html}${script}`
}

/**
 * ```canvas 代码块的渲染：把内容当自包含 HTML 在沙箱 iframe 里跑起来。
 *
 * 安全边界靠 iframe 的 sandbox 属性，不靠内容审查：
 * - 只给 allow-scripts：脚本可以运行，但 iframe 是不透明源（unique origin），
 *   拿不到父页面的 DOM、cookie、localStorage，也发不出同源请求。
 * - 绝不同时给 allow-same-origin —— 那两个权限组合起来等于没有沙箱，
 *   脚本可以直接操作父页面。
 * - 不给 allow-modals、allow-forms：产物不该弹系统对话框或提交表单。
 * - 不给 allow-top-navigation，产物无法把用户带去别的页面。
 *
 * 高度随内容自适应：产物上报自己的高度，父页面据此设 iframe 高度，
 * 避免内部出现滚动条。上下限由 MIN_HEIGHT / MAX_HEIGHT 约束。
 *
 * 流式生成期间先不渲染 iframe：srcdoc 每次变化都会重建文档，
 * 边生成边重建会一直闪，也会反复执行半截脚本。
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
  const sandboxed = useMemo(() => withHeightReporter(html), [html])
  const empty = html.length === 0
  /** 产物上报的内容高度；拿到之前先用下限占位 */
  const [height, setHeight] = useState(MIN_HEIGHT)
  const frameRef = useRef<HTMLIFrameElement>(null)

  // 只接受来自本 iframe、且形如 {type, height:number} 的消息；数值按上下限钳制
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

  // 生成中：只提示，不渲染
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
   * 新标签里全屏查看。
   *
   * 不能直接把产物写进新标签：`about:blank` 与 `blob:` 都和本站同源，
   * 产物里的脚本能读到 localStorage 里的 API Key。
   *
   * 做法是往新标签写一张**我们自己的可信包装页**（只有一行样式 + 一个沙箱 iframe），
   * 再把产物交给那个 iframe。iframe 不带 allow-same-origin，产物处于不透明源，
   * 因此拿不到包装页的任何数据——而包装页本身没有执行任何模型内容。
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
