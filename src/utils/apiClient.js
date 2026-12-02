const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const TOKEN_STORAGE_KEY = 'queuesense_session_tokens';

export function getStoredTokens() {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY) || sessionStorage.getItem(TOKEN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredTokens(tokens, remember = false) {
  if (!tokens) {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    return;
  }
  const serialized = JSON.stringify(tokens);
  if (remember) {
    localStorage.setItem(TOKEN_STORAGE_KEY, serialized);
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } else {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, serialized);
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function refreshTokensIfPossible() {
  const tokens = getStoredTokens();
  if (!tokens?.refreshToken) return null;
  const remember = Boolean(localStorage.getItem(TOKEN_STORAGE_KEY));

  try {
    const res = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokens.refreshToken }),
    });
    if (!res.ok) {
      setStoredTokens(null);
      return null;
    }
    const data = await res.json();
    if (data?.session?.accessToken) {
      setStoredTokens(data.session, remember);
      return data.session.accessToken;
    }
    return null;
  } catch {
    return null;
  }
}

export async function apiRequest(path, options = {}) {
  const tokens = getStoredTokens();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (tokens?.accessToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${tokens.accessToken}`;
  }

  const doFetch = (hdrs) =>
    fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: hdrs,
    });

  let response = await doFetch(headers);

  if (response.status === 401 && tokens?.refreshToken && !path.startsWith('/api/auth/login')) {
    const newAccessToken = await refreshTokensIfPossible();
    if (newAccessToken) {
      response = await doFetch({ ...headers, Authorization: `Bearer ${newAccessToken}` });
    }
  }

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.text();

  if (!response.ok) {
    const message = typeof payload === 'object' ? payload?.error || 'Request failed' : 'Request failed';
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }

  return payload;
}

export { API_BASE_URL };
