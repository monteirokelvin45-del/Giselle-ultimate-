let _capacitorHttp = null;

async function getCapacitorHttp() {
  if (_capacitorHttp === null) {
    try {
      const { CapacitorHttp } = await import('@capacitor/core');
      _capacitorHttp = Capacitor.isNativePlatform() ? CapacitorHttp : null;
    } catch {
      _capacitorHttp = null;
    }
  }
  return _capacitorHttp;
}

function buildInit(options, token) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return {
    method: options.method || 'GET',
    headers,
    ...(options.body ? { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) } : {}),
  };
}

function extractBody(capResponse) {
  const contentType = (capResponse.headers || {})['content-type'] || '';
  const body = capResponse.data;
  if (contentType.includes('application/json') && typeof body === 'string') {
    try { return JSON.parse(body); } catch { return body; }
  }
  return body;
}

/**
 * Faz uma requisição HTTP JSON. Quando rodando em ambiente nativo
 * (Capacitor/Android WebView), usa CapacitorHttp para contornar
 * bloqueios de CORS e Mixed Content que o fetch do WebView pode impor.
 * Em ambiente web/Node, usa fetch normalmente (compatível com MSW).
 */
export async function requestJson(url, options = {}, token = '') {
  const init = buildInit(options, token);
  const method = (options.method || 'GET').toUpperCase();

  const capHttp = await getCapacitorHttp();

  let response;
  let data;

  if (capHttp) {
    const capResponse = await capHttp[method.toLowerCase()]({
      url,
      ...init,
    });
    response = {
      ok: capResponse.status >= 200 && capResponse.status < 300,
      status: capResponse.status,
      headers: new Headers(capResponse.headers || {}),
    };
    data = extractBody(capResponse);
  } else {
    response = await fetch(url, init);
    const contentType = response.headers.get('content-type') || '';
    data = contentType.includes('application/json') ? await response.json() : await response.text();
  }

  if (!response.ok && response.status !== 202) {
    const message =
      typeof data === 'object'
        ? data?.detail?.message || data?.detail || data?.message || `Falha ${response.status}`
        : data || `Falha ${response.status}`;
    const error = new Error(typeof message === 'string' ? message : JSON.stringify(message));
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return { data, status: response.status };
}

export { getCapacitorHttp };
