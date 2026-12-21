
let csrfToken = null;

const j = async (response) => {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || response.statusText);
  return data;
};

async function request(url, options = {}, useCsrf = false) {
  const headers = { ...(options.headers || {}) };
  if (useCsrf && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  return fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  }).then(j);
}

export const api = {
  health: () => request('/api/health'),

  login: async (username, password) => {
    const data = await request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    csrfToken = data.csrfToken;
    return data;
  },

  me: async () => {
    const data = await request('/api/auth/me');
    csrfToken = data.csrfToken || null;
    return data;
  },

  logout: async () => {
    const data = await request('/api/auth/logout', { method: 'POST' }, true);
    csrfToken = null;
    return data;
  },

  screen: (fd) => request('/api/screen', { method: 'POST', body: fd }, true),
  list: (p = {}) => request('/api/screenings?' + new URLSearchParams(Object.entries(p).filter(([, v]) => v))),
  get: (id) => request('/api/screenings/' + id),
  remove: (id) => request('/api/screenings/' + id, { method: 'DELETE' }, true),
  stats: () => request('/api/stats'),
  watchlist: () => request('/api/watchlist'),

  addWatch: (b) => request('/api/watchlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b),
  }, true),

  delWatch: (id) => request('/api/watchlist/' + id, { method: 'DELETE' }, true),
  audit: () => request('/api/audit'),

  decide: (b) => request('/api/decision', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b),
  }, true),
};
