const j = async (r) => {
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
};
export const api = {
  health: () => fetch('/api/health').then(j),
  screen: (fd) => fetch('/api/screen', { method: 'POST', body: fd }).then(j),
  list: (p = {}) => fetch('/api/screenings?' + new URLSearchParams(Object.entries(p).filter(([, v]) => v))).then(j),
  get: (id) => fetch('/api/screenings/' + id).then(j),
  remove: (id) => fetch('/api/screenings/' + id, { method: 'DELETE' }).then(j),
  stats: () => fetch('/api/stats').then(j),
  watchlist: () => fetch('/api/watchlist').then(j),
  addWatch: (b) => fetch('/api/watchlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(j),
  delWatch: (id) => fetch('/api/watchlist/' + id, { method: 'DELETE' }).then(j),
  audit: () => fetch('/api/audit').then(j),
  decide: (b) => fetch('/api/decision', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(j),
};
