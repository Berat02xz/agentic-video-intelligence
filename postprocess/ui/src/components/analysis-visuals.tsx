export interface ChartSlice { label: string; value: number; color: string }
export const CHART_COLORS = ["var(--primary)", "#98b9ad", "#9d9bc0", "#b99c7b", "#7899b3", "#a5ae87"]

export function DonutChart({ slices, label, center, caption }: { slices: ChartSlice[]; label: string; center?: string; caption?: string }) {
  const valid = slices.filter(slice => Number.isFinite(slice.value) && slice.value > 0)
  const total = valid.reduce((sum, slice) => sum + slice.value, 0)
  let offset = 0
  return <svg className="donut-chart" viewBox="0 0 144 144" role="img" aria-label={label}>
    <title>{label}</title>
    <circle className="donut-track" cx={72} cy={72} r={56} />
    {valid.map(slice => {
      const share = slice.value / total * 100, start = offset
      offset += share
      return <circle key={slice.label} cx={72} cy={72} r={56} pathLength={100} stroke={slice.color}
        strokeDasharray={`${Math.max(0, share - Math.min(.8, share * .08))} 100`} strokeDashoffset={-start} transform="rotate(-90 72 72)" />
    })}
    {center && <text className="donut-value" x={72} y={caption ? 70 : 78} textAnchor="middle">{center}</text>}
    {caption && <text className="donut-caption" x={72} y={90} textAnchor="middle">{caption}</text>}
  </svg>
}

export function MiniBars({ values, label }: { values: number[]; label: string }) {
  const bars = values.slice(0, 24), maximum = Math.max(1, ...bars)
  return <svg className="mini-bars" viewBox="0 0 96 42" role="img" aria-label={label}>
    <title>{label}</title>
    {bars.map((value, index) => <rect key={index} x={index * 96 / bars.length + 1} y={40 - value / maximum * 34}
      width={Math.max(1, 96 / bars.length - 2)} height={value > 0 ? Math.max(2, value / maximum * 34) : 0} rx={1.5} />)}
    {!bars.length && <path d="M 2 40 H 94" />}
  </svg>
}

/** Average adjacent values so tiny overview charts never create thousands of nodes. */
export function sampleSeries(values: number[]) {
  const count = Math.min(values.length, 24)
  return Array.from({ length: count }, (_, index) => {
    const first = Math.floor(index * values.length / count), last = Math.floor((index + 1) * values.length / count)
    return values.slice(first, last).reduce((sum, value) => sum + value, 0) / Math.max(1, last - first)
  })
}
