import React from 'react';

export const SEV_ORDER = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
export const sevClass = (s) => ({ critical: 'crit', high: 'high', medium: 'med', low: 'low', info: 'info' }[s] || 'low');
export const bandColor = (b) => ({ HIGH: '#7f1d1d', MEDIUM: '#9a6b00', LOW: '#1e3a5f', CLEAR: '#14532d' }[b] || '#555');

export function Panel({ title, right, children, tight }) {
  return (
    <section className="panel">
      <header><h2>{title}</h2>{right && <div className="tag-wrap" style={{ marginLeft: 'auto' }}>{right}</div>}</header>
      <div className={'body' + (tight ? ' tight' : '')}>{children}</div>
    </section>
  );
}

export function Meter({ label, value, color }) {
  const unavailable = value == null || value === '' || Number.isNaN(Number(value));
  const v = unavailable ? 0 : Math.max(0, Math.min(100, Number(value)));
  const c = color || (v >= 70 ? '#7f1d1d' : v >= 40 ? '#926b00' : '#2f6b46');
  return (
    <div className="meter">
      <div className="lbl">{label}</div>
      <div className="bar"><i style={{ width: v + '%', background: c }} /></div>
      <div className="n">{unavailable ? 'n/a' : Math.round(v)}</div>
    </div>
  );
}

export function Tag({ kind, children }) {
  return <span className={'tag ' + (kind || '')}>{children}</span>;
}

export function KV({ items }) {
  return (
    <dl className="kv">
      {items.map(([k, v, extra]) => (
        <React.Fragment key={k}>
          <dt>{k}</dt>
          <dd>{v === null || v === undefined || v === ''
            ? <span className="faint">— not read —</span>
            : v}{extra}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function Empty({ children }) { return <div className="empty">{children}</div>; }

export function Logo() {
  return (
    <svg width="18" height="20" viewBox="0 0 18 20" fill="none">
      <path d="M9 1 1.5 4v6.2C1.5 14.6 4.6 18.2 9 19c4.4-.8 7.5-4.4 7.5-8.8V4L9 1Z"
        stroke="#fff" strokeWidth="1.3" fill="#9a3412" fillOpacity=".35" />
      <path d="M5.4 9.9 8 12.5l4.6-4.8" stroke="#fff" strokeWidth="1.5" strokeLinecap="square" />
    </svg>
  );
}

export function Sparkline({ data, w = 240, h = 40 }) {
  if (!data || data.length < 2) return <div className="faint tiny">insufficient history</div>;
  const max = 100, n = data.length;
  const pts = data.map((d, i) => [(i / (n - 1)) * w, h - (d / max) * h]);
  const path = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <line x1="0" y1={h - (45 / max) * h} x2={w} y2={h - (45 / max) * h} stroke="#c9c6ba" strokeDasharray="2 3" />
      <line x1="0" y1={h - (75 / max) * h} x2={w} y2={h - (75 / max) * h} stroke="#e0b4ac" strokeDasharray="2 3" />
      <path d={`${path} L ${w} ${h} L 0 ${h} Z`} fill="#1e3a5f" opacity=".08" />
      <path d={path} fill="none" stroke="#1e3a5f" strokeWidth="1.4" />
      {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="1.6" fill={data[i] >= 75 ? '#7f1d1d' : '#1e3a5f'} />)}
    </svg>
  );
}

export function Donut({ segments, size = 118 }) {
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  const r = size / 2 - 11, cx = size / 2, cy = size / 2, C = 2 * Math.PI * r;
  let off = 0;
  return (
    <svg width={size} height={size}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#e2e0d6" strokeWidth="14" />
      {segments.map((s, i) => {
        const len = (s.value / total) * C;
        const el = <circle key={i} cx={cx} cy={cy} r={r} fill="none" stroke={s.color} strokeWidth="14"
          strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off}
          transform={`rotate(-90 ${cx} ${cy})`} />;
        off += len; return el;
      })}
      <text x={cx} y={cy + 1} textAnchor="middle" fontFamily="ui-monospace, monospace"
        fontSize="21" fontWeight="600" fill="#1d2229">{total}</text>
      <text x={cx} y={cy + 15} textAnchor="middle" fontSize="8.5" letterSpacing="1.4" fill="#8b9099">TOTAL</text>
    </svg>
  );
}

export function Bars({ rows, color = '#1e3a5f' }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div>
      {rows.map((r) => (
        <div key={r.label} className="meter" style={{ gridTemplateColumns: '110px 1fr 34px' }}>
          <div className="lbl mono" style={{ fontSize: 11 }}>{r.label}</div>
          <div className="bar"><i style={{ width: (r.value / max) * 100 + '%', background: r.color || color }} /></div>
          <div className="n">{r.value}</div>
        </div>
      ))}
      {!rows.length && <div className="faint tiny">no data</div>}
    </div>
  );
}
