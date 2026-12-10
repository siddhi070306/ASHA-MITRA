import { API_BASE_URL } from '../config';

/**
 * Wrapper around fetch that automatically attaches the stored JWT Bearer token
 * and dispatches an 'asha-unauthorized' event if the backend returns 401.
 */
export async function authFetch(pathOrUrl, options = {}) {
  const token = localStorage.getItem('token');
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${API_BASE_URL}${pathOrUrl}`;

  const headers = {
    ...(options.headers || {}),
  };

  if (token && !token.startsWith('offline-token-')) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (response.status === 401 && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('asha-unauthorized'));
  }

  return response;
}
