export const API_BASE_STORAGE_KEY = 'giselle-api-base-url';

const ANDROID_EMULATOR_HOST = '10.0.2.2';

// URL de servidor padrão usada como fallback automático quando nenhuma
// URL de backend foi configurada pelo usuário nem por variável de ambiente.
// Pode ser sobrescrita em build time via VITE_API_BASE_URL.
const DEFAULT_API_BASE_URL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) || 'https://api.giselle.space';

export function normalizeApiBase(value) {
  // Fallback automático: sem URL configurada, usar o servidor padrão
  // em vez de lançar exceção e bloquear a aplicação (especialmente no Capacitor/Android).
  if (!value || String(value).trim() === '') {
    return DEFAULT_API_BASE_URL;
  }
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw new Error('Informe um URL absoluto do servidor, como https://seu-space.hf.space.');
  }
  const isEmulatorHttp = url.protocol === 'http:' && url.hostname === ANDROID_EMULATOR_HOST;
  if (url.protocol !== 'https:' && !isEmulatorHttp) {
    throw new Error('Use HTTPS. HTTP só é permitido para o host especial 10.0.2.2 do emulador Android.');
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Informe somente a origem do servidor, sem credenciais, caminho, query ou fragmento.');
  }
  return url.origin;
}

export function resolveApiUrl(path, { native = false, baseUrl = '' } = {}) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
    throw new Error('O caminho da API deve ser relativo à origem e começar com uma única barra.');
  }
  if (!native) return path;
  const base = normalizeApiBase(baseUrl);
  return new URL(path, `${base}/`).toString();
}
