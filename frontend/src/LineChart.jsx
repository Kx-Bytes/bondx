import React, { useState } from 'react';

/**
 * Minimal dependency-free SVG line chart.
 * series: [{ name, color, dashed, points: [{x, y}] }]
 */
export default function LineChart({ series, xLabel, yLabel, height = 240, xFormat = (v) => v, yFormat = (v) => v.toFixed(2) }) {
  const [hover, setHover] = useState(null);
  const W = 640;
  const H = height;
  const pad = { l: 58, r: 16, t: 14, b: 40 };
  const all = series.flatMap((s) => s.points);
  if (all.length === 0) return null;
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  let yMin = Math.min(...ys);
  let yMax = Math.max(...ys);
  if (yMin === yMax) {
    yMin -= 1;
    yMax += 1;
  }
  const yPad = (yMax - yMin) * 0.08;
  yMin -= yPad;
  yMax += yPad;
  const sx = (x) => pad.l + ((x - xMin) / (xMax - xMin || 1)) * (W - pad.l - pad.r);
  const sy = (y) => pad.t + (1 - (y - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);
  const ticks = (min, max, n) => Array.from({ length: n + 1 }, (_, i) => min + ((max - min) * i) / n);
  const xTicks = [...new Set(series[0].points.map((p) => p.x))];
  const showX = xTicks.length <= 12 ? xTicks : ticks(xMin, xMax, 6);

  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = null;
    series[0].points.forEach((p, i) => {
      const d = Math.abs(sx(p.x) - px);
      if (!best || d < best.d) best = { d, i };
    });
    setHover(best ? best.i : null);
  };

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={yLabel}>
        {ticks(yMin, yMax, 4).map((t) => (
          <g key={`y${t}`}>
            <line x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} className="grid" />
            <text x={pad.l - 8} y={sy(t) + 4} textAnchor="end" className="tick">
              {yFormat(t)}
            </text>
          </g>
        ))}
        {showX.map((t) => (
          <text key={`x${t}`} x={sx(t)} y={H - pad.b + 18} textAnchor="middle" className="tick">
            {xFormat(t)}
          </text>
        ))}
        <text x={(pad.l + W - pad.r) / 2} y={H - 4} textAnchor="middle" className="axis-label">
          {xLabel}
        </text>
        {series.map((s) => (
          <g key={s.name}>
            <polyline
              fill="none"
              stroke={s.color}
              strokeWidth="2"
              strokeDasharray={s.dashed ? '5 4' : undefined}
              points={s.points.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')}
            />
            {!s.dashed && s.points.map((p) => <circle key={p.x} cx={sx(p.x)} cy={sy(p.y)} r="3" fill={s.color} />)}
          </g>
        ))}
        {hover !== null && (
          <line x1={sx(series[0].points[hover].x)} x2={sx(series[0].points[hover].x)} y1={pad.t} y2={H - pad.b} className="cursor" />
        )}
      </svg>
      <div className="legend">
        {series.map((s) => (
          <span key={s.name}>
            <i style={{ background: s.color, opacity: s.dashed ? 0.6 : 1 }} />
            {s.name}
            {hover !== null && s.points[hover] ? `: ${yFormat(s.points[hover].y)}` : ''}
          </span>
        ))}
        {hover !== null && <span className="muted">at {xFormat(series[0].points[hover].x)}</span>}
      </div>
    </div>
  );
}
