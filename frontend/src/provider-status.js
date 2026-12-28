export function classifyProviderFailure(error) {
  const status = Number(error?.status);
  if (!Number.isFinite(status) || status === 0) return 'offline';
  if (status === 429) return 'rate-limited';
  if (status >= 502) return 'offline';
  return 'error';
}

export function providerStatusLabel(status) {
  switch (status) {
    case 'online': return 'RESPONDE';
    case 'offline': return 'SEM RESPOSTA';
    case 'rate-limited': return 'LIMITE ATINGIDO';
    case 'error': return 'ERRO NO PEDIDO';
    default: return 'NÃO TESTADA';
  }
}

export function providerStatusHint(status) {
  switch (status) {
    case 'online': return 'Última conversa recebeu resposta';
    case 'offline': return 'Verifique a conexão do backend com o provedor';
    case 'rate-limited': return 'O provedor limitou pedidos; aguarde e tente novamente';
    case 'error': return 'O servidor respondeu com erro ao pedido';
    default: return 'Ainda não foi testado com uma conversa';
  }
}
