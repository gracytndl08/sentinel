import React, { useState } from 'react';

const L = [
  ['portrait', 'Portrait window', 'face'],
  ['ela', 'ELA hotspots', 'ela'],
  ['text', 'Text anomalies', 'text'],
  ['stamps', 'Seals', 'stamp'],
  ['mrz', 'MRZ band', 'mrz'],
  ['clone', 'Clone pairs', 'ela'],
  ['words', 'OCR words', 'word'],
];

export default function Viewer({ result }) {
  const [on, setOn] = useState({ portrait: true, ela: true, text: true, stamps: true, mrz: true, clone: false, words: false });
  const [heat, setHeat] = useState(false);
  const f = result.forensics || {};
  const dims = result.ocr?.dims || { width: 1, height: 1 };
  const toggle = (k) => setOn((s) => ({ ...s, [k]: !s[k] }));

  const pct = (b) => ({ left: b.x * 100 + '%', top: b.y * 100 + '%', width: b.w * 100 + '%', height: b.h * 100 + '%' });

  return (
    <div>
      <div className="viewer">
        <img src={heat && result.files.ela ? result.files.ela : result.files.document} alt="document under inspection" />
        <div className="ov">
          {on.portrait && f.face?.portrait_box && (
            <div className="box face" style={pct(f.face.portrait_box)}>
              <span className="cap">PORTRAIT</span>
            </div>
          )}
          {on.mrz && f.mrz_band?.found && (
            <div className="box mrz" style={pct(f.mrz_band.box)}><span className="cap">MRZ</span></div>
          )}
          {on.ela && (f.ela?.hotspots || []).map((h, i) => (
            <div key={'e' + i} className="box ela" style={{ ...pct(h), opacity: 0.35 + h.intensity * 2 }} />
          ))}
          {on.text && (f.text_geometry?.anomalies || []).map((a, i) => (
            <div key={'t' + i} className="box text" style={pct(a)}>
              <span className="cap">Δh {(a.delta * 100).toFixed(0)}%</span>
            </div>
          ))}
          {on.stamps && (f.stamps?.stamps || []).map((s, i) => (
            <div key={'s' + i} className="box stamp" style={{ ...pct(s), borderColor: s.suspicious ? '#ff5a3c' : '#4fd1ff' }}>
              <span className="cap" style={{ color: s.suspicious ? '#ff5a3c' : '#4fd1ff' }}>
                SEAL {i + 1}{s.suspicious ? ' ⚠' : ''}
              </span>
            </div>
          ))}
          {on.clone && (f.copy_move?.pairs || []).map((p, i) => (
            <React.Fragment key={'c' + i}>
              <div className="box ela" style={{ left: p.x1 * 100 + '%', top: p.y1 * 100 + '%', width: '2.4%', height: '3.2%' }} />
              <div className="box ela" style={{ left: p.x2 * 100 + '%', top: p.y2 * 100 + '%', width: '2.4%', height: '3.2%' }} />
            </React.Fragment>
          ))}
          {on.words && (result.ocr?.words || []).map((w, i) => (
            <div key={'w' + i} className="box word" title={`${w.text} · ${w.conf}%`}
              style={{
                left: (w.x / dims.width) * 100 + '%', top: (w.y / dims.height) * 100 + '%',
                width: (w.w / dims.width) * 100 + '%', height: (w.h / dims.height) * 100 + '%',
                borderColor: w.conf < 60 ? 'rgba(255,90,60,.8)' : 'rgba(80,180,255,.5)',
              }} />
          ))}
        </div>
      </div>
      <div className="layerbar">
        {L.map(([k, lbl]) => (
          <label key={k}><input type="checkbox" checked={!!on[k]} onChange={() => toggle(k)} />{lbl}</label>
        ))}
        {result.files.ela && (
          <label style={{ marginLeft: 'auto' }}>
            <input type="checkbox" checked={heat} onChange={() => setHeat(!heat)} />ELA heat map
          </label>
        )}
      </div>
    </div>
  );
}
