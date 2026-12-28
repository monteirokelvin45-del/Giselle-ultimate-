export const API_BASE_STORAGE_KEY = 'giselle-api-base-url';

const ANDROID_EMULATOR_HOST = '10.0.2.2';

// Endpoint público e funcional do Pollinations (formato OpenAI compatível).
// Usado como fallback direto quando nenhuma URL de backend customizada é informada.
// Pode ser sobrescrita em build time via VITE_API_BASE_URL.
export const DEFAULT_API_BASE_URL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) || 'https://text.pollinations.ai';

// Caminho de chat compatível com a API OpenAI do Pollinations.
export const DEFAULT_CHAT_PATH = '/openai/v1/chat/completions';

// Modelo padrão usado pelo Pollinations quando não há backend próprio.
export const DEFAULT_CHAT_MODEL = 'qwen-coder';

export function isConfiguredApiBase() {
  const value = typeof localStorage !== 'undefined' ? localStorage.getItem(API_BASE_STORAGE_KEY) : null;
  return Boolean(value && String(value).trim() !== '');
}

export function normalizeApiBase(value) {
  // Fallback automático: sem URL configurada, usar o servidor público do Pollinations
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
