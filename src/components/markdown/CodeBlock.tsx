import { useTranslate } from '../../i18n/index.js'
import { memo, useEffect, useMemo, useReducer, useState } from 'react'
import Prism from 'prismjs'
import {
  getHighlightLang,
  isHighlightLoaded,
  loadHighlight,
} from '../../services/markdown/highlight.js'
import { IconCheckOutline16, IconCopyOutline16 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { copyText } from '../../utils/clipboard.js'
import { MermaidDiagram } from './MermaidDiagram.js'
import { CanvasArtifact } from './CanvasArtifact.js'
import styles from './CodeBlock.module.css'

type ToggleConfig = {
  preview: boolean
  label: string
  previewLabel: string
  codeLabel: string
  onToggle: () => void
}

const CodeInfoRow = ({
  code,
  infostring,
  toggle,
}: {
  code: string
  infostring: string
  toggle?: ToggleConfig
}) => {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  return (
    <div className={styles.container}>
      {toggle ? (
        <div className="md-code-block-switch" aria-label={toggle.label}>
          <button
            type="button"
            className={styles.button}
            aria-pressed={toggle.preview}
            onClick={() => !toggle.preview && toggle.onToggle()}
          >
            {toggle.previewLabel}
          </button>
          <button
            type="button"
            className={styles.button}
            aria-pressed={!toggle.preview}
            onClick={() => toggle.preview && toggle.onToggle()}
          >
            {toggle.codeLabel}
          </button>
        </div>
      ) : (
        <span className={styles.name}>{infostring}</span>
      )}
      <button
        type="button"
        className={styles.button}
        onClick={async () => {
          if (!(await copyText(code))) {
            showToast({ key: 'copyFailed' })
            return
          }
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
        <span>{t(copied ? 'copied' : 'copy')}</span>
      </button>
    </div>
  )
}

export const CodeBlock = memo(function CodeBlock({
  code,
  infostring,
  loading = false,
  allowCanvas = true,
}: {
  code: string
  infostring: string
  loading?: boolean
  /** 为 false 时 canvas 代码块只显示原文，不渲染产物 */
  allowCanvas?: boolean
}) {
  const t = useTranslate()
  const lang = infostring.toLowerCase()
  const isMermaid = lang === 'mermaid'
  const isCanvas = lang === 'canvas'
  const hasPreview = isMermaid || (isCanvas && allowCanvas)
  const [showPreview, setShowPreview] = useState(true)
  // 语言包注册在全局 Prism 上，加载完成后靠一次强制重渲染生效
  const rerender = useReducer((n: number) => n + 1, 0)[1]
  // canvas 的内容是 HTML，代码视图按 markup 高亮
  const highlightLang = getHighlightLang(isCanvas ? 'html' : infostring)
  const loaded = highlightLang !== null && isHighlightLoaded(highlightLang)
  useEffect(() => {
    if (highlightLang === null || loaded) {
      return
    }
    let unmounted = false
    loadHighlight(highlightLang).then(() => {
      if (!unmounted) {
        rerender()
      }
    })
    return () => {
      unmounted = true
    }
  }, [highlightLang, loaded, rerender])
  const renderedHtml = useMemo(() => {
    const name = highlightLang !== null && loaded ? highlightLang : 'plaintext'
    return Prism.highlight(code, Prism.languages[name], name)
  }, [code, highlightLang, loaded])
  const toggle: ToggleConfig | undefined = !hasPreview
    ? undefined
    : {
        preview: showPreview,
        label: t(isCanvas ? 'canvasSwitchLabel' : 'mermaidSwitchLabel'),
        previewLabel: t(isCanvas ? 'canvasPreview' : 'mermaidDiagram'),
        codeLabel: t(isCanvas ? 'canvasCode' : 'mermaidCode'),
        onToggle: () => setShowPreview((show) => !show),
      }
  return (
    <div className="md-code-block">
      <div className="md-code-block-banner">
        <CodeInfoRow code={code} infostring={infostring} toggle={toggle} />
      </div>
      {hasPreview && showPreview ? (
        isMermaid ? (
          <MermaidDiagram code={code} loading={loading} />
        ) : (
          <CanvasArtifact code={code} loading={loading} />
        )
      ) : (
        <pre dangerouslySetInnerHTML={{ __html: renderedHtml }}></pre>
      )}
    </div>
  )
})
