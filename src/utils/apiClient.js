const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const TOKEN_STORAGE_KEY = 'queuesense_session_tokens';
const DISPLAY_TOKEN_KEY = 'queuesense_kiosk_display_token';

const slowListeners = new Set();
let activeSlowCount = 0;

export function subscribeSlowBackend(listener) {
  slowListeners.add(listener);
  return () => slowListeners.delete(listener);
}

function notifySlow(isSlow) {
  for (const fn of slowListeners) fn(isSlow);
}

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

export function getStoredDisplayToken() {
  try {
    return sessionStorage.getItem(DISPLAY_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredDisplayToken(token) {
  try {
    if (!token) sessionStorage.removeItem(DISPLAY_TOKEN_KEY);
    else sessionStorage.setItem(DISPLAY_TOKEN_KEY, token);
  } catch {
    // ignore storage failures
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
  const displayToken = options.displayToken || getStoredDisplayToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (options.useDisplayToken && displayToken) {
    headers['X-Display-Token'] = displayToken;
  } else if (tokens?.accessToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${tokens.accessToken}`;
  } else if (displayToken && !headers['X-Display-Token']) {
    headers['X-Display-Token'] = displayToken;
  }

  const doFetch = async (hdrs) => {
    let markedSlow = false;
    const timer = setTimeout(() => {
      markedSlow = true;
      activeSlowCount += 1;
      notifySlow(true);
    }, 3000);

    try {
      return await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers: hdrs,
      });
    } finally {
      clearTimeout(timer);
      if (markedSlow) {
        activeSlowCount = Math.max(0, activeSlowCount - 1);
        if (activeSlowCount === 0) notifySlow(false);
      }
    }
  };

  let response = await doFetch(headers);

  if (response.status === 401 && tokens?.refreshToken && !options.useDisplayToken && !path.startsWith('/api/auth/login')) {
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

export function resolveMediaUrl(pathOrUrl) {
  if (!pathOrUrl) return pathOrUrl;
  if (pathOrUrl.startsWith('/api/media/')) {
    return `${API_BASE_URL}${pathOrUrl}`;
  }
  return pathOrUrl;
}

export { API_BASE_URL };
