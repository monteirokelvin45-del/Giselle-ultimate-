# Integração de SDKs de IA e chat

## Estado atual do Giselle

A aplicação web/Android usa React com Vite, mas o único proprietário do gateway de modelos é o backend Python/FastAPI (`server_core.py`). Esse backend envia pedidos ao endpoint OpenAI-compatible do Pollinations, aplica limites, retries, valida modelos e faz redação de conteúdo sensível no limite de saída. O cliente usa o endpoint same-origin `/api/v1/chat/completions` e não guarda chave de provedor.

## Vercel AI SDK

O AI SDK é uma biblioteca TypeScript/JavaScript para chamadas de modelos e interfaces de chat; não é um cliente Python que possa substituir diretamente o `PollinationsGateway`. Instalar `ai` no bundle web e chamar o provedor do browser criaria um segundo caminho que contorna a redação, retries e política de modelos do backend. O pacote do servidor também não pode ser importado dentro do processo FastAPI.

**Decisão nesta arquitetura:** manter o FastAPI como único gateway e não adicionar uma dependência AI SDK sem um runtime TypeScript do lado do servidor. A integração segura recomendada, se o backend for migrado ou receber um serviço TS, é encapsular os mesmos limites de segurança em um endpoint servidor com AI SDK e adaptar a UI ao protocolo de stream; não expor chaves nem chamar o provedor diretamente do navegador. A integração runtime do AI SDK, portanto, permanece pendente e não é representada como concluída.

## Chat SDK

O pacote `chat` do Vercel Chat SDK destina-se a bots multicanal (Slack, Teams, Discord, Telegram, GitHub, WhatsApp e adaptadores relacionados). O Giselle é um cockpit web/Android, não um bot de plataforma; adicionar esse pacote não melhoraria a tela de chat atual. Reavaliar apenas se o escopo incluir um desses canais e webhooks de entrada.

## `vercel-labs/open-agents`

O repositório fornece exemplos e orientações de agentes que acompanham o AI SDK; não é um SDK/runtime drop-in para o backend Python. A skill de referência foi instalada e fixada ao commit `71cac9f3874b3fcd0082a3f3db7ce63db87feafd`. Reutilizar padrões depois de definir ferramentas e políticas de execução próprias; não importar seu código de exemplo como agente de produção sem adaptação e auditoria.

## Validação da infraestrutura relacionada

- O frontend chama caminhos relativos e o Vite encaminha para o FastAPI local (`127.0.0.1:8000` por padrão), não diretamente para o navegador do usuário.
- CORS aceita `https://localhost` para Capacitor por padrão; uma lista explícita `CORS_ALLOW_ORIGINS` substitui o padrão.
- A rota do provedor continua sujeita à disponibilidade externa do Pollinations. Esta sandbox não permite testar diretamente hosts fora da lista de saída; testes automatizados locais usam um servidor HTTP simulado e validam autenticação, retry, validação e respostas de erro.
