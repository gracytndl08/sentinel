
const j = async (r) => {
  if (!r.ok) {
    throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  }
  return r.json();
};

export const api = {
  // Authentication
  login: (credentials) =>
    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(credentials)
    }).then(j),

  logout: () =>
    fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin'
    }).then(j),

  me: () =>
    fetch('/api/auth/me', {
      credentials: 'same-origin'
    }).then(j),

  // Existing APIs
  health: () => fetch('/api/health').then(j),

  screen: (fd) =>
    fetch('/api/screen', {
      method: 'POST',
      body: fd,
      credentials: 'same-origin'
    }).then(j),

  list: (p = {}) =>
    fetch('/api/screenings?' + new URLSearchParams(
      Object.entries(p).filter(([, v]) => v)
    ), { credentials: 'same-origin' }).then(j),

  get: (id) =>
    fetch('/api/screenings/' + id, { credentials: 'same-origin' }).then(j),

  remove: (id) =>
    fetch('/api/screenings/' + id, {
      method: 'DELETE',
      credentials: 'same-origin'
    }).then(j),

  stats: () =>
    fetch('/api/stats', { credentials: 'same-origin' }).then(j),

  watchlist: () =>
    fetch('/api/watchlist', { credentials: 'same-origin' }).then(j),

  addWatch: (b) =>
    fetch('/api/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(b)
    }).then(j),

  delWatch: (id) =>
    fetch('/api/watchlist/' + id, {
      method: 'DELETE',
      credentials: 'same-origin'
    }).then(j),

  audit: () =>
    fetch('/api/audit', { credentials: 'same-origin' }).then(j),

  decide: (b) =>
    fetch('/api/decision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(b)
    }).then(j),
};
