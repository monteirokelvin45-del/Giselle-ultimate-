const TOKEN_PATTERN = /\b(?:sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16})\b|\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i;
const CREDENTIAL_ASSIGNMENT = /\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|password|passwd|secret)\s*[:=]\s*(['"]?)([^\s,;'"<>]{8,})/i;
const OTP_PATTERN = /\b(?:otp|one[- ]time(?:\s+(?:code|password))?|verification(?:\s+code)?|security\s+code|código(?:\s+de)?\s+verificação|código\s+de\s+segurança|senha(?:\s+de\s+uso\s+único)?)\D{0,24}\d{4,8}\b/i;
const CARD_PATTERN = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;
const normalize = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function luhn(value) {
  const digits = [...value].filter((char) => /\d/.test(char)).map(Number);
  if (digits.length < 13 || digits.length > 19) return false;
  const parity = digits.length % 2;
  return digits.reduce((sum, digit, index) => {
    if (index % 2 === parity) digit = digit * 2 - (digit > 4 ? 9 : 0);
    return sum + digit;
  }, 0) % 10 === 0;
}

export function containsSensitiveMemory(text) {
  if (TOKEN_PATTERN.test(text) || CREDENTIAL_ASSIGNMENT.test(text) || OTP_PATTERN.test(text)) return true;
  CARD_PATTERN.lastIndex = 0;
  return [...text.matchAll(CARD_PATTERN)].some((match) => luhn(match[0]));
}

export function readMemories(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem('giselle-memories') || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item) => item && typeof item.id === 'string' && typeof item.note === 'string'
      && item.note.length <= 240 && Number.isFinite(item.createdAt) && !containsSensitiveMemory(item.note)).slice(0, 50);
  } catch { return []; }
}

export function interpretMemoryCommand(content, memories) {
  const text = content.trim();
  const save = text.match(/^(?:giselle[, ]*)?(?:lembra(?:-te)?|lembre|memoriza|guarda na memoria|remember)\s+(?:que\s+)?(.{3,240})$/i);
  if (save) {
    const note = save[1].trim();
    if (containsSensitiveMemory(note)) return { type: 'blocked', reply: 'Não guardei essa informação: parece conter uma chave, senha, código de verificação ou número de cartão.' };
    const duplicate = memories.find((item) => normalize(item.note) === normalize(note));
    if (duplicate) return { type: 'unchanged', reply: 'Já tenho essa lembrança guardada localmente.' };
    if (memories.length >= 50) return { type: 'blocked', reply: 'A memória local chegou ao limite de 50 notas. Apague algumas antes de guardar outra.' };
    return { type: 'save', note, reply: 'Anotado neste dispositivo. Essa lembrança não será incluída automaticamente no pedido à IA.' };
  }

  if (/^(?:esquece|apaga|limpa|forget)\s+(?:tudo|todas(?:\s+as)?\s+mem[oó]rias|todas\s+as\s+lembran[çc]as|everything|all memories)[.!?]*$/i.test(text)) {
    return { type: 'clear', reply: 'Apaguei as lembranças locais deste dispositivo.' };
  }

  const listRequest = /^(?:o que (?:voc[eê]|te) (?:lembra|lembras|pediu para lembrar)|minhas mem[oó]rias|listar mem[oó]rias|what do you remember|show my memories)[?!.\s]*$/i.test(text);
  const parkQuery = /^(?:onde (?:eu )?(?:estacionei|estacionei o carro)|where did i park)\b/i.test(text);
  if (listRequest || parkQuery) {
    let matches = memories;
    if (parkQuery) matches = memories.filter((item) => /estacion|park/i.test(item.note));
    return { type: 'answer', reply: matches.length ? `Lembranças locais:\n${matches.map((item) => `• ${item.note}`).join('\n')}` : 'Não encontrei lembranças locais para essa pergunta.' };
  }

  const forget = text.match(/^(?:esquece|apaga|forget)\s+(.{2,160})$/i);
  if (forget) {
    const query = normalize(forget[1]);
    const terms = query.split(/\W+/).filter((term) => term.length >= 3);
    const matches = memories.filter((item) => {
      const note = normalize(item.note);
      return terms.some((term) => note.includes(term) || (term.startsWith('estacion') && note.includes('estacion')) || (term === 'park' && note.includes('park')));
    });
    if (!matches.length) return { type: 'unchanged', reply: 'Não encontrei uma lembrança correspondente; nenhuma foi apagada.' };
    return { type: 'delete', ids: matches.map((item) => item.id), reply: `Apaguei ${matches.length} lembrança(s) local(is).` };
  }
  return null;
}
