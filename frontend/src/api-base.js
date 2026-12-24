export const API_BASE_STORAGE_KEY = 'giselle-api-base-url';

const ANDROID_EMULATOR_HOST = '10.0.2.2';

/**
 * Configuration problems are not AI failures. The cockpit uses `code` to tell
 * "no server configured" apart from "the gateway answered badly"; conflating
 * them once produced a chat error that blamed the model for a local typo.
 */
export class ApiConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ApiConfigError';
    this.code = code;
  }
}

export function normalizeApiBase(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) {
    throw new ApiConfigError(
      'server_not_configured',
      'Nenhum servidor foi configurado neste dispositivo.',
    );
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ApiConfigError(
      'server_invalid',
      `"${trimmed.slice(0, 60)}" não é um endereço de servidor. Use a origem completa, por exemplo https://seu-space.hf.space.`,
    );
  }
  const isEmulatorHttp = url.protocol === 'http:' && url.hostname === ANDROID_EMULATOR_HOST;
  if (url.protocol !== 'https:' && !isEmulatorHttp) {
    throw new ApiConfigError(
      'server_invalid',
      'Use HTTPS. HTTP só é permitido para o host especial 10.0.2.2 do emulador Android.',
    );
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new ApiConfigError(
      'server_invalid',
      'Informe somente a origem do servidor, sem credenciais, caminho, query ou fragmento.',
    );
  }
  return url.origin;
}

export function resolveApiUrl(path, { native = false, baseUrl = '' } = {}) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
    throw new ApiConfigError('path_invalid', 'O caminho da API deve ser relativo à origem e começar com uma única barra.');
  }
  if (!native) return path;
  const base = normalizeApiBase(baseUrl);
  return new URL(path, `${base}/`).toString();
}

/** True when a native build has something to talk to. Cheap: one storage read. */
export function hasConfiguredServer({ native = false, storage = null } = {}) {
  if (!native) return true;
  try {
    return Boolean(String((storage || globalThis.localStorage)?.getItem(API_BASE_STORAGE_KEY) || '').trim());
  } catch {
    return false;
  }
}

/**
 * Classifies a failed backend call into the one thing the operator can act on.
 * Deliberately never claims a gateway round-trip that did not happen.
 */
export function describeApiFailure(error, { baseUrl = '' } = {}) {
  if (error instanceof ApiConfigError || error?.code === 'server_not_configured' || error?.code === 'server_invalid') {
    return {
      kind: 'config',
      headline: error.code === 'server_not_configured'
        ? 'A Giselle ainda não sabe onde fica o servidor.'
        : 'O endereço do servidor é inválido.',
      detail: error.message,
      // No request left the device: the flow list must say so.
      attempted: false,
    };
  }
  if (error instanceof TypeError || error?.name === 'TypeError') {
    return {
      kind: 'network',
      headline: 'Não foi possível alcançar o servidor.',
      detail: baseUrl
        ? `Nenhuma resposta de ${baseUrl}. Verifique a rede, o certificado e se o backend está publicado.`
        : 'Nenhuma resposta do backend.',
      attempted: true,
    };
  }
  const status = error?.status;
  if (status === 401 || status === 403) {
    return {
      kind: 'auth',
      headline: 'O servidor recusou o token.',
      detail: 'Confira o BROWSER_API_TOKEN em Configurações — ele deve ser idêntico ao do backend.',
      attempted: true,
    };
  }
  if (status === 503) {
    return {
      kind: 'unavailable',
      headline: 'O servidor ainda está a ligar.',
      detail: 'O backend respondeu 503. Aguarde alguns segundos e tente de novo.',
      attempted: true,
    };
  }
  if (typeof status === 'number') {
    return {
      kind: 'server',
      headline: `O servidor respondeu com erro ${status}.`,
      detail: error.message || 'A tentativa falhou antes de produzir uma resposta.',
      attempted: true,
    };
  }
  return {
    kind: 'unknown',
    headline: 'Não consegui falar com a IA agora.',
    detail: error?.message || 'Erro inesperado no cockpit.',
    attempted: true,
  };
}
