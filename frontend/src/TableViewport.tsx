import { type ComponentProps, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'

export function TableViewport({ ref, children, ...props }: ComponentProps<'div'>) {
  const viewport = useRef<HTMLDivElement>(null)
  const [hasMoreColumns, setHasMoreColumns] = useState(false)
  useImperativeHandle(ref, () => viewport.current!, [])

  useLayoutEffect(() => {
    const element = viewport.current
    const table = element?.querySelector('table')
    if (!element || !table) return
    const update = () => setHasMoreColumns(element.scrollWidth > element.clientWidth + 1)
    const observer = new ResizeObserver(update)
    observer.observe(element)
    observer.observe(table)
    update()
    return () => observer.disconnect()
  }, [])

  return <div ref={viewport} {...props}>
    {hasMoreColumns && <p className="table-scroll-hint">Scroll horizontally for more columns</p>}
    {children}
  </div>
}
