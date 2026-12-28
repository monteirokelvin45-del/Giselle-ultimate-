export async function requestJson(url, options = {}, token = '') {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(url, { ...options, headers });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok && response.status !== 202) {
    const message = typeof data === 'object'
      ? data?.detail?.message || data?.detail || data?.message || `Falha ${response.status}`
      : data || `Falha ${response.status}`;
    const error = new Error(typeof message === 'string' ? message : JSON.stringify(message));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return { data, status: response.status };
}
