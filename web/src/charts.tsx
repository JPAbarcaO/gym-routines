import { useRef, useState } from 'react'

export interface Pt { x: string; y: number } // x = YYYY-MM-DD
const dShort = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('es-CL', { day: 'numeric', month: 'short' })

/** Gráfico de línea de una sola serie (SVG propio, sin librerías): crosshair + tooltip al pasar/tocar, y tabla alternativa. */
export function LineChart({ points, unit, label, decimals = 1 }: { points: Pt[]; unit: string; label: string; decimals?: number }) {
  const [hover, setHover] = useState<number | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const W = 320, H = 150, L = 38, R = 14, T = 12, B = 24
  const t = points.map((p) => new Date(p.x + 'T12:00:00').getTime())
  const ys = points.map((p) => p.y)
  const dmin = Math.min(...ys), dmax = Math.max(...ys)
  let lo = dmin, hi = dmax
  if (lo === hi) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.15; lo -= pad; hi += pad
  const X = (i: number) => (t[t.length - 1] === t[0] ? (L + W - R) / 2 : L + ((t[i] - t[0]) / (t[t.length - 1] - t[0])) * (W - L - R))
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B)
  const f = (v: number) => v.toFixed(decimals)
  const ticks = dmin === dmax ? [dmin] : [dmin, (dmin + dmax) / 2, dmax]
  const active = hover ?? points.length - 1
  const move = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * W
    let best = 0
    points.forEach((_, i) => { if (Math.abs(X(i) - x) < Math.abs(X(best) - x)) best = i })
    setHover(best)
  }
  const many = points.length > 20
  const leftPct = Math.min(85, Math.max(15, (X(active) / W) * 100))
  return (
    <div className="chart">
      <div className="chart-title">{label}</div>
      <div className="chart-wrap">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: de ${f(points[0].y)} a ${f(points[points.length - 1].y)} ${unit} entre ${dShort(points[0].x)} y ${dShort(points[points.length - 1].x)}`}
          onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
          {ticks.map((v) => (
            <g key={v}>
              <line className="grid" x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} />
              <text x={L - 5} y={Y(v) + 3} textAnchor="end">{f(v)}</text>
            </g>
          ))}
          <text x={L} y={H - 6} textAnchor="start">{dShort(points[0].x)}</text>
          {points.length > 1 && <text x={W - R} y={H - 6} textAnchor="end">{dShort(points[points.length - 1].x)}</text>}
          {hover !== null && <line className="cross" x1={X(hover)} x2={X(hover)} y1={T} y2={H - B} />}
          {points.length > 1 && <polyline className="line" points={points.map((p, i) => `${X(i)},${Y(p.y)}`).join(' ')} />}
          {points.map((p, i) => (!many || i === active || i === points.length - 1) && (
            <circle key={i} className="dot" cx={X(i)} cy={Y(p.y)} r={i === active ? 5.5 : 4.5} />
          ))}
        </svg>
        <div className="chart-tip" style={{ left: leftPct + '%', top: (Y(points[active].y) / H) * 100 + '%' }}>
          <b>{f(points[active].y)} {unit}</b><span>{dShort(points[active].x)}</span>
        </div>
      </div>
      <details>
        <summary className="muted small">Ver tabla</summary>
        <table className="chart-table">
          <tbody>{[...points].reverse().map((p) => <tr key={p.x}><td>{dShort(p.x)}</td><td>{f(p.y)} {unit}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  )
}

/** Anillo de avance con el % al centro; se pone verde y hace un pulso al llegar a 100 %. */
export function Ring({ pct, label, sub }: { pct: number; label: string; sub?: string }) {
  const r = 42, C = 2 * Math.PI * r
  return (
    <div className="ringbox">
      <svg className={'ring' + (pct === 100 ? ' full' : '')} viewBox="0 0 100 100" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <circle className="ring-track" cx="50" cy="50" r={r} />
        <circle className="ring-fill" cx="50" cy="50" r={r} strokeDasharray={`${(C * pct) / 100} ${C}`} transform="rotate(-90 50 50)" />
        <text x="50" y="50" textAnchor="middle" dominantBaseline="central">{pct}%</text>
      </svg>
      <div>
        <b>{label}</b>
        {sub && <div className="muted">{sub}</div>}
      </div>
    </div>
  )
}

/** Variación respecto a la medición anterior: ▼ verde si baja, ▲ rojo si sube. */
export function Delta({ now, prev, unit, decimals = 1 }: { now: number | null | undefined; prev: number | null | undefined; unit: string; decimals?: number }) {
  if (now == null || prev == null) return null
  const d = Math.round((now - prev) * 10 ** decimals) / 10 ** decimals
  if (d === 0) return <span className="delta same" aria-label="sin cambios">＝ sin cambios</span>
  return (
    <span className={'delta ' + (d < 0 ? 'down' : 'up')} aria-label={`${d < 0 ? 'bajó' : 'subió'} ${Math.abs(d)} ${unit}`}>
      {d < 0 ? '▼' : '▲'} {Math.abs(d).toFixed(decimals)} {unit}
    </span>
  )
}
