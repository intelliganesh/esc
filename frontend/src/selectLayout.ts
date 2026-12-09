type Rectangle = Pick<DOMRectReadOnly, 'left' | 'top' | 'right' | 'bottom'>

export function selectMenuLayout(anchor: Rectangle, viewport: Rectangle) {
  const inset = 8
  const gap = 5
  const minLeft = viewport.left + inset
  const maxRight = viewport.right - inset
  const minTop = viewport.top + inset
  const maxBottom = viewport.bottom - inset
  const width = Math.max(0, Math.min(Math.max(anchor.right - anchor.left, 320), maxRight - minLeft))
  const left = Math.max(minLeft, Math.min(anchor.left, maxRight - width))
  const belowStart = Math.max(minTop, Math.min(anchor.bottom + gap, maxBottom))
  const aboveEnd = Math.max(minTop, Math.min(anchor.top - gap, maxBottom))
  const below = maxBottom - belowStart
  const above = aboveEnd - minTop
  const openAbove = below < 270 && above > below
  const maxHeight = Math.max(0, Math.min(270, openAbove ? above : below))
  return {
    left,
    width,
    maxHeight,
    top: openAbove ? aboveEnd - maxHeight : belowStart,
    alignBottom: openAbove ? aboveEnd : undefined,
  }
}
