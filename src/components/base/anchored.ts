import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react'

/** 浮层与视口边缘的最小间距 */
export const VIEWPORT_PADDING = 8

export type Side = 'top' | 'bottom'
export type Align = 'start' | 'center' | 'end'

export type AnchoredPosition = {
  top: number
  left?: number
  right?: number
  maxHeight?: number
}

export type AnchoredOptions = {
  /** 优先出现的一侧，放不下时翻到另一侧 */
  side?: Side
  /** 相对触发元素的水平对齐方式 */
  align?: Align
  /** 水平方向的额外偏移，在按视口边缘收口之前叠加 */
  alignOffset?: number
  /** 与触发元素之间的间距 */
  offset?: number
  /** 纵向可用高度上限；给出时按视口剩余空间收缩并允许滚动 */
  maxHeight?: number
  /** 判定「空间不足、需要翻面」的最小纵向空间 */
  minSpace?: number
  /** 用第一个子元素测量：触发元素自身不产生盒子时（display: contents）rect 是空矩形 */
  measureFirstChild?: boolean
  /** 内容标识，变化时绘制前同步重测——交给 ResizeObserver 会先按旧位置画一帧再回弹 */
  measureKey?: unknown
}

const clampLeft = (left: number, width: number) =>
  Math.max(VIEWPORT_PADDING, Math.min(left, window.innerWidth - width - VIEWPORT_PADDING))

const alignLeft = (anchor: DOMRect, width: number, align: Align, alignOffset: number) => {
  if (align === 'center') {
    return clampLeft(anchor.left + anchor.width / 2 - width / 2 + alignOffset, width)
  }
  if (align === 'end') {
    return Math.max(VIEWPORT_PADDING, anchor.right - width + alignOffset)
  }
  return clampLeft(anchor.left + alignOffset, width)
}

const resolveSide = (spaceAbove: number, spaceBelow: number, preferred: Side, needed: number) => {
  const fitsAbove = spaceAbove >= needed
  const fitsBelow = spaceBelow >= needed
  if (fitsAbove && !fitsBelow) {
    return 'top'
  }
  if (fitsBelow && !fitsAbove) {
    return 'bottom'
  }
  if (fitsAbove) {
    return preferred
  }
  return spaceAbove > spaceBelow ? 'top' : 'bottom'
}

/** 浮层挂在 body 上按视口坐标 fixed 定位；挂载测量出尺寸前 position 为 null */
export const useAnchoredPosition = <T extends HTMLElement, F extends HTMLElement>(
  open: boolean,
  {
    side = 'bottom',
    align = 'start',
    alignOffset = 0,
    offset = 4,
    maxHeight,
    minSpace = 160,
    measureFirstChild = false,
    measureKey,
  }: AnchoredOptions = {}
) => {
  const anchorRef = useRef<T | null>(null) as MutableRefObject<T | null>
  const floatingRef = useRef<F | null>(null) as MutableRefObject<F | null>
  const [position, setPosition] = useState<AnchoredPosition | null>(null)

  const applyPosition = useCallback((next: AnchoredPosition) => {
    setPosition((previous) =>
      previous &&
      previous.top === next.top &&
      previous.left === next.left &&
      previous.right === next.right &&
      previous.maxHeight === next.maxHeight
        ? previous
        : next
    )
  }, [])

  const getAnchor = useCallback(
    () =>
      measureFirstChild
        ? (anchorRef.current?.firstElementChild as HTMLElement | null)
        : anchorRef.current,
    [anchorRef, measureFirstChild]
  )

  const update = useCallback(() => {
    const anchor = getAnchor()
    const floating = floatingRef.current
    if (!anchor || !floating) {
      return
    }
    const rect = anchor.getBoundingClientRect()
    // 锚点不可见时 rect 全为 0，用它算位置会把浮层摆到视口左上角；保持上一次的位置
    if (rect.width === 0 && rect.height === 0) {
      return
    }
    const spaceAbove = rect.top - offset - VIEWPORT_PADDING
    const spaceBelow = window.innerHeight - rect.bottom - offset - VIEWPORT_PADDING

    if (maxHeight === undefined) {
      const { width, height } = floating.getBoundingClientRect()
      const resolved = resolveSide(spaceAbove, spaceBelow, side, height)
      applyPosition({
        top: resolved === 'top' ? rect.top - offset - height : rect.bottom + offset,
        left: alignLeft(rect, width, align, alignOffset),
      })
      return
    }

    const resolved = resolveSide(spaceAbove, spaceBelow, side, minSpace)
    const available = Math.max(0, resolved === 'top' ? spaceAbove : spaceBelow)
    const height = Math.max(40, Math.min(maxHeight, available, floating.scrollHeight + 2))
    applyPosition({
      top:
        resolved === 'top'
          ? Math.max(VIEWPORT_PADDING, rect.top - offset - height)
          : rect.bottom + offset,
      right: Math.max(VIEWPORT_PADDING, window.innerWidth - rect.right),
      maxHeight: height,
    })
  }, [align, alignOffset, applyPosition, floatingRef, getAnchor, maxHeight, minSpace, offset, side])

  useLayoutEffect(() => {
    if (open) {
      update()
    }
  }, [measureKey, open, update])

  /* 打开期间跟踪渲染时无法预知的位置变化：浮层或锚点尺寸、窗口尺寸、任意滚动容器滚动（对应 @floating-ui autoUpdate） */
  useLayoutEffect(() => {
    if (!open) {
      return
    }
    const floating = floatingRef.current
    if (!floating) {
      return
    }
    const anchor = getAnchor()
    const observer = new ResizeObserver(() => update())
    observer.observe(floating)
    if (anchor) {
      observer.observe(anchor)
    }
    window.addEventListener('scroll', update, { capture: true, passive: true })
    window.addEventListener('resize', update, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', update, { capture: true })
      window.removeEventListener('resize', update)
    }
  }, [floatingRef, getAnchor, open, update])

  useEffect(() => {
    if (!open) {
      setPosition(null)
    }
  }, [open])

  return { anchorRef, floatingRef, position }
}

export const useDismiss = (
  open: boolean,
  refs: RefObject<HTMLElement | null>[],
  onDismiss: () => void,
  { captureEscape = false }: { captureEscape?: boolean } = {}
) => {
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss
  const refsRef = useRef(refs)
  refsRef.current = refs

  useEffect(() => {
    if (!open) {
      return
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      const inside = refsRef.current.some((ref) => ref.current?.contains(target))
      if (!inside) {
        onDismissRef.current()
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      if (captureEscape) {
        event.stopPropagation()
      }
      onDismissRef.current()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, captureEscape)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, captureEscape)
    }
  }, [open, captureEscape])
}

/** 悬停类浮层的进出延迟：同一时间只有一个待执行的切换 */
export const useDelayedOpen = () => {
  const [open, setOpen] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const schedule = useCallback((next: boolean, delay: number) => {
    window.clearTimeout(timer.current)
    if (delay <= 0) {
      setOpen(next)
      return
    }
    timer.current = window.setTimeout(() => setOpen(next), delay)
  }, [])
  const cancel = useCallback(() => window.clearTimeout(timer.current), [])
  return { open, setOpen, schedule, cancel }
}
