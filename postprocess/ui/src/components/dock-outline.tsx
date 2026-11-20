import { useLayoutEffect, useRef, useState } from "react"
/** One measured contour follows both the search crown and the timeline shelf. */
export function DockOutline({ joined }: { joined: boolean }) {
  const svg = useRef<SVGSVGElement>(null)
  const [geometry, setGeometry] = useState({ width: 1000, x: 240, y: -46, crownWidth: 520, height: 46 })
  useLayoutEffect(() => {
    const dock = svg.current?.parentElement
    const search = dock?.querySelector<HTMLElement>(".workspace-search")
    if (!dock || !search) return
    const measure = () => {
      const bounds = dock.getBoundingClientRect(), crown = search.getBoundingClientRect()
      if (!bounds.width || !crown.width) return
      const next = { width: bounds.width, x: crown.left - bounds.left, y: crown.top - bounds.top, crownWidth: crown.width, height: crown.height }
      setGeometry(previous => Object.keys(next).every(key => Math.abs(next[key as keyof typeof next] - previous[key as keyof typeof next]) < .5) ? previous : next)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(dock); observer.observe(search); measure()
    return () => observer.disconnect()
  }, [])
  const { width, x, y, crownWidth, height } = geometry
  const right = x + crownWidth, radius = Math.min(23, height / 2), bottom = y + height
  const crown = `L ${x} ${y + radius} Q ${x} ${y} ${x + radius} ${y} H ${right - radius} Q ${right} ${y} ${right} ${y + radius}`
  const joinLeft = Math.min(10, Math.max(0, x - 24)), joinRight = Math.min(10, Math.max(0, width - right - 24))
  const path = joined
    ? `M 1 23 Q 1 1 ${Math.min(23, x)} 1 H ${x - joinLeft} Q ${x} 1 ${x} ${1 - joinLeft} ${crown} V ${1 - joinRight} Q ${right} 1 ${right + joinRight} 1 H ${width - Math.min(23, width - right)} Q ${width - 1} 1 ${width - 1} 23`
    : `M ${x} ${bottom - radius} ${crown} V ${bottom - radius} Q ${right} ${bottom} ${right - radius} ${bottom} H ${x + radius} Q ${x} ${bottom} ${x} ${bottom - radius} Z`
  return <svg ref={svg} className="dock-outline" aria-hidden="true" focusable="false" data-joined={joined}
    viewBox={`0 -48 ${width} 74`} preserveAspectRatio="none">
    <path className="dock-outline-base" d={path} />
  </svg>
}
