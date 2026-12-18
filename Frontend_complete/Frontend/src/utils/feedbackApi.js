// Thin client for the feedback endpoints. All data comes from the backend/database.
const API_BASE_URL =import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:8000' : 'https://smart-route-aqi3.onrender.com');

const authHeaders = () => {
  const token = localStorage.getItem('arogya_access_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

// FastAPI returns `detail` as a string for HTTP errors and as a list of objects for validation errors.
async function readError(res, fallback) {
  try {
    const body = await res.json();
    if (typeof body.detail === 'string') return body.detail;
    if (Array.isArray(body.detail) && body.detail.length) {
      return body.detail
        .map((d) => (d.msg || '').replace(/^Value error, /, ''))
        .filter(Boolean)
        .join(' ');
    }
  } catch {
    /* response had no JSON body */
  }
  if (res.status === 401) return 'Your session has expired. Please sign in again.';
  return fallback;
}

async function request(path, options, fallback) {
  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, options);
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  if (!res.ok) throw new Error(await readError(res, fallback));
  return res.status === 204 ? null : res.json();
}

const jsonHeaders = () => ({ 'Content-Type': 'application/json', ...authHeaders() });

export const fetchFeedback = ({ limit = 10, offset = 0 } = {}) =>
  request(`/feedback?limit=${limit}&offset=${offset}`, { headers: authHeaders() }, 'Could not load reviews.');

export const fetchFeedbackStats = () =>
  request('/feedback/stats', undefined, 'Could not load review statistics.');

export const submitFeedback = (payload) =>
  request(
    '/feedback/submit',
    { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(payload) },
    'Submission failed. Please try again.'
  );

export const updateFeedback = (id, payload) =>
  request(
    `/feedback/${id}`,
    { method: 'PUT', headers: jsonHeaders(), body: JSON.stringify(payload) },
    'Could not save your changes.'
  );

export const deleteFeedback = (id) =>
  request(`/feedback/${id}`, { method: 'DELETE', headers: authHeaders() }, 'Could not delete this review.');
