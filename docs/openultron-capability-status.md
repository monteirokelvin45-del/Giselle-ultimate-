# Estado das habilidades inspiradas no OpenUltron

Este inventário distingue recursos integrados de referências visuais, protótipos limitados e capacidades que ainda requerem trabalho nativo/serviços. As funcionalidades do OpenUltron são descritas pelo próprio projeto; não foram instaladas nem testadas aqui.

| Habilidade solicitada | Estado na Giselle | Limite importante |
| --- | --- | --- |
| Voice ID / ignorar outras vozes | **Não ativo** | O plugin atual devolve transcrição, não um embedding de locutor; a voz não é autenticação. |
| Wake word “Giselle”, mãos livres, STT totalmente offline | **Não ativo** | O ditado só começa ao tocar no microfone e depende do serviço de fala do dispositivo/navegador, que pode usar rede. |
| Voz da Giselle | **Parcial** | TTS Android/navegador lê respostas com as vozes disponíveis localmente; não adiciona uma voz metálica customizada. |
| Pilot / controlar apps Android | **Parcial e limitado** | O cockpit tem automação Playwright isolada, ações protegidas por aprovação e a ponte Termux já existente para toques aprovados. Não é um Accessibility Service global nem dirige todos os apps. |
| “Sim/Não” antes de ações externas | **Ativo para os compositores desta app** | E-mail, Agenda, WhatsApp, SMS e discador abrem rascunho/discador após confirmação. Não há envio automático. Ações do browser mantêm o centro de aprovações. |
| Orb/HUD e humanoide, sete cores | **Ativo** | Orb WebGL2 com fallback de CSS; humanoide é um avatar geométrico, não um agente em vídeo. O fluxo do chat mostra eventos verificáveis. |
| Clima, notícias, DuckDuckGo/Wikipedia | **Atalho web** | Abre uma busca no browser externo. Não extrai nem resume automaticamente a página no chat; a consulta vai ao site escolhido. |
| Alarmes, timers e lembretes | **Parcial** | O app abre as telas de alarme/timer para revisão. Lembretes usam notificação local Android e permissão do utilizador; o modo Doze/OEM pode atrasar a entrega. |
| Música, volume e brilho instantâneos | **Atalhos de definições apenas** | Abre ecrãs de som/brilho; não controla esses recursos silenciosamente nem oferece controles de media ainda. |
| Calendar e Gmail | **Abrir apps / preparar rascunho** | Pode abrir os apps e preparar templates/rascunhos. Não lê caixas de entrada ou agenda via OAuth, nem sincroniza contas. |
| Vision/câmera e “o que está na tela” | **Não ativo** | O contrato de chat atual é texto. Não há captura de câmera, OCR ou envio de imagem ao modelo nesta entrega. |
| Memória local | **Ativo com comandos e gestão** | “Lembra que…”, “o que você lembra?”, “Onde estacionei?” e “esquece…” executam localmente. Notas ficam em `localStorage` da WebView, não criptografadas, e não são anexadas ao prompt. Padrões conhecidos de segredos são bloqueados ao salvar. |
| ADHD-friendly / acessibilidade | **Modo Foco visual** | Reduz efeitos/painéis laterais e simplifica a conversa. Não é diagnóstico, terapia nem substituto de configurações de acessibilidade do Android. |
| Modelo local offline | **Não ativo** | A inferência segue no backend remoto; nenhum LLM foi empacotado no APK. |
| Screen, clipboard e manutenção do PC | **Fora do alvo atual** | O repositório disponibiliza um cliente Android/Web e backend remoto, não um agente instalado no PC pessoal. Não é seguro agir sobre o PC do utilizador por meio do contentor remoto.

## Barreiras antes de ampliar automação

Um Pilot global exigiria serviço Android Accessibility separado, escopo explícito de apps, bloqueio de bancos/gestores de senha, barra STOP sempre visível, log auditável, confirmação por tipo de efeito e testes em Android 11+ real. Voice ID precisa de reconhecimento de locutor local validado contra reprodução/TV e não pode ser tratado como autorização financeira. Visão exige consentimento por captura, revisão de permissões, retenção efêmera e provedor com suporte multimodal comprovado. Integração Calendar/Gmail de leitura exige OAuth no dispositivo com scopes mínimos, revogação e fluxo de consentimento do próprio Google.
