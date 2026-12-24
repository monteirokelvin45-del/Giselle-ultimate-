# Giselle

Base das Fases 1–5: API FastAPI, cockpit React 18 mobile, browser Chromium/Playwright, driver Huawei/Termux e gerador de Hugging Face Spaces. O cockpit operacional tem as abas **Chat**, **Visor** e **Espaços**, com noVNC 1280×720, captura de tela em aprovações, ditado pt-BR quando suportado pelo navegador e mini-apps numéricos validados armazenados localmente. Nginx multiplexa cockpit, API, noVNC e WebSockets na porta única `7860`; Chromium usa Xvfb `:99`.

## Executar em Docker

```bash
docker build -t giselle .
docker run --rm \
  -e VNC_PASSWORD='Giselle8' \
  -e BROWSER_API_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')" \
  -p 7860:7860 giselle
```

No Hugging Face Spaces, selecione Docker, mantenha a porta `7860` e configure `VNC_PASSWORD` e `BROWSER_API_TOKEN` em **Settings → Variables and secrets → Secrets**. Para conectar o Huawei, gere um `HARDWARE_NODE_TOKEN` aleatório (mínimo 32 caracteres) e configure o mesmo valor como Secret no Space e na configuração privada do Termux. O build tem uma etapa Node para compilar o cockpit; Node não vai para a imagem de execução.

- API: `http://localhost:7860/`
- Cockpit PWA: `http://localhost:7860/cockpit/` (`/cockpit.html` é um alias de compatibilidade)
- API e OpenAPI: `http://localhost:7860/docs`
- Saúde: `/healthz` e `/readyz`
- noVNC: `/vnc/` — a senha VNC será solicitada
- Chat IA compatível com OpenAI: `POST /api/v1/chat/completions` (keyless, modelos `qwen-coder` e `llama`)
- Tarefas longas autenticadas: `POST /api/v1/tasks` e `GET /api/v1/tasks/{task_id}` (resposta `202`, workers assíncronos e fila limitada)
- Tarefas recorrentes: `POST /api/v1/schedules` agenda um prompt de chat; `GET /api/v1/schedules`, `GET /api/v1/schedules/{id}`, `POST .../pause`, `POST .../resume`, `POST .../run-now` e `DELETE /api/v1/schedules/{id}` (máximo de 16 agendamentos, intervalo entre 60 s e 24 h, backoff exponencial em rejeições)
- Nó Termux/Huawei: status online em `GET /api/v1/hardware/status`; `POST /api/v1/hardware/commands` enfileira `call`, `tap`, `speak`, `status` e wake-lock, usando `BROWSER_API_TOKEN`; o telefone consulta a fila e envia o resultado com `HARDWARE_NODE_TOKEN` separado. Ligações/toques/voz exigem confirmação humana, nó online e opt-in local.
- Geração segura de mini-app: `POST /api/v1/spaces/generate` (Bearer token obrigatório; JSON validado, sem execução de código livre)
- Navegador manual: `/api/v1/browser/...`
- Agent Browser em background: `POST /api/v1/agent-browser/goals` executa metas com planejamento limitado por IA; `POST /api/v1/agent-browser/scrapes` compara até 8 URLs de busca; `POST /api/v1/agent-browser/purchases` roda fluxos curtos e pausáveis. Consulte `GET /api/v1/agent-browser/tasks/{task_id}`.
- Aprovações: Cockpit → **Aprovações**; captura autenticada em `GET /api/v1/browser/approvals/{id}/screenshot`. Os cliques/teclas de um fluxo de compra pausam sempre para decisão humana.

`VNC_PASSWORD` deve conter exatamente 8 caracteres ASCII alfanuméricos, `_` ou `-`, devido ao protocolo VNC legado. `BROWSER_API_TOKEN` deve ter pelo menos 32 caracteres. O cockpit o guarda apenas em `sessionStorage` da aba e envia o token como `Authorization: Bearer`; não o envia à IA. Sem token válido, o controle remoto permanece protegido. Não reutilize a senha VNC.

## Desenvolvimento do cockpit

```bash
cd frontend
npm ci
npm run dev
```

O Vite expõe `0.0.0.0:5173` e usa caminhos relativos para API e noVNC; `VITE_GISELLE_API_PROXY` configura o proxy server-side (padrão `http://127.0.0.1:7860`). O browser do usuário não chama `localhost` para acessar serviços. Produção compila com `npm run build` e Nginx serve os arquivos estáticos com fallback SPA.

## APK Android debug (Capacitor)

O cliente React também pode ser empacotado como app Android nativa com Capacitor. Requisitos locais: Node 20+, JDK 21, Android SDK Platform 35 e Android Build Tools; aceite as licenças do SDK. Na pasta do projeto:

```bash
npm ci --prefix frontend
npm run android:debug --prefix frontend
```

O APK debug assinado com a chave de desenvolvimento fica em `frontend/android/app/build/outputs/apk/debug/app-debug.apk`. Instalação via ADB: `adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk`.

Sem toolchain local: o workflow **Android debug APK** publica o mesmo arquivo como artefato `giselle-android-debug-apk` (retenção de 14 dias). O GitHub entrega artefatos em `.zip` — descompacte para obter o `app-debug.apk`. A página do run e o zip direto aparecem no resumo do job **Publish the download link**.

Na primeira abertura, vá a **Configurações → Servidor da Giselle** e informe a origem HTTPS do backend publicado, por exemplo `https://seu-space.hf.space`. Depois configure o `BROWSER_API_TOKEN` nesta app. O URL do servidor fica no armazenamento local do aparelho; HTTP é recusado, exceto `http://10.0.2.2` para o Android Emulator. Para permitir as chamadas cross-origin da app, inclua `https://localhost` em `CORS_ALLOW_ORIGINS` no backend/Space. A app nativa usa bundle local; a API/IA e o noVNC continuam sendo serviços do backend remoto.

O build Android usa `npm run build:android` (Vite com raiz local) e `npx cap sync android`. O `npm run build` normal continua produzindo a PWA com prefixo `/cockpit/` para Nginx.

## CI e validação

Dois workflows em `.github/workflows/`:

| Workflow | O que roda |
| --- | --- |
| **Android debug APK** (`android-debug-apk.yml`) | `npm ci` → testes do cockpit → `npm run android:sync` → `./gradlew assembleDebug` → verificação do APK → artefato `giselle-android-debug-apk` (14 dias) |
| **Validate Giselle** (`validate.yml`) | 5 jobs: suíte Python (56 testes), cockpit (testes + build Vite + asserção do base `/cockpit/`), ponte Termux (`bash -n` + `tests/test_huawei_node.sh` + testes Python), bundle do Space (gera e inspeciona) e **`docker build` + boot real** com sonda nas rotas do Nginx |

O job de Docker é o que faltava: a imagem sobe com `VNC_PASSWORD`/`BROWSER_API_TOKEN` dummy e o CI exige `2xx/3xx` em `/healthz`, `/readyz`, `/`, `/docs`, `/openapi.json`, `/cockpit/`, `/cockpit.html`, `/api/v1/models` e `/vnc/`, além de `401` em `/api/v1/browser/status` e `/api/v1/schedules` sem token. O job também exerce o agendador dentro da imagem: cria um agendamento autenticado, lê a lista, exige o `422` de intervalo inválido e confere que `schedules.json` apareceu em `GISELLE_STATE_DIR`. Pule a construção da imagem num dispatch com o input **Não construir a imagem Docker**.

O build Android usa cache do Gradle (`actions/setup-java` com `cache: gradle`) e `concurrency` cancela runs substituídos da mesma ref. Se o Gradle falhar, o resumo do job traz as últimas linhas do log e um `::error` com a causa; se o Gradle "vencer" sem produzir APK, o step **Verify the APK** falha antes do upload (checa existência, tamanho mínimo e `AndroidManifest.xml` dentro do archive).

## Tarefas recorrentes (agendador)

`TaskScheduler` relembra prompts de chat no intervalo escolhido, reaproveitando a fila
`TaskOrchestrator` que já existe — não há um segundo mecanismo de execução.

```bash
curl -X POST http://localhost:7860/api/v1/schedules \
  -H "Authorization: Bearer $BROWSER_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"prompt":"compare o preco das passagens LPM-MAP desta semana","interval_seconds":3600}'
```

Regras deliberadas:

- **O primeiro disparo é imediato** (próximo tick de 1 s) e depois o intervalo assume; assim o operador vê um resultado real sem esperar a hora inteira.
- **Estados**: `active`, `paused`, `cancelled`. `pause` congela; `resume` marca a próxima execução **um intervalo à frente** em vez de liberar uma rajada de execuções perdidas.
- **Backoff**: se a submissão for recusada (fila cheia, modelo não permitido), o próximo ciclo espera `intervalo * 2^falhas`, limitado a 1 h. Um gateway keyless sob rate limit não é martelado.
- **Limite**: 16 agendamentos simultâneos (`429` acima disso), para não esfomear a fila de tasks.
- **O prompt fica retido**, diferentemente das tasks comuns, que descartam o prompt — um agendamento precisa ser reproduzível. Por isso o `DELETE` é o que de fato apaga, e o `GET` devolve o prompt para o cockpit exibir.
- **Sobrevive a reinício quando há volume persistente.** `GISELLE_STATE_DIR` define onde a agenda é gravada (`schedules.json`, escrita atômica via arquivo temporário + `os.replace`, permissão `0600` porque os prompts podem citar contas e preços). Sem a variável, o caminho `/data` de um Hugging Face Space é usado se existir e for gravável; em qualquer outro lugar a agenda fica só em memória. Um snapshot corrompido é ignorado com aviso — a API sobe vazia em vez de não subir.

  Um reinício **não** libera rajada: ao carregar, toda execução vencida é empurrada um intervalo inteiro à frente, e contadores (`runs`, `failures`, `paused`) são preservados.

  ```yaml
  # supervisord/nginx à parte, basta dar ao processo um volume montado
  GISELLE_STATE_DIR=/data
  ```

A IA continua a mesma do chat (`qwen-coder`, `llama`), e cada disparo gera uma task comum consultável em `/api/v1/tasks/{task_id}`.

## Escala visual do cockpit

O cockpit mira o aparelho: no Android os rótulos nunca descem de 11 px, o texto da
conversa fica em 15 px, os campos aceitam 16 px (evita o zoom do iOS) e os controles
primários têm alvo de toque de 44 px. As bordas dos campos usam `--line-input`,
medidas em 3.51:1; `--line` é separador decorativo e não precisa disso.

A medição é reproduzível, não opinião:

```bash
python tools/measure_contrast.py   # compõe o card translúcido e mede cada par (WCAG 2 + APCA)
```

Ele calcula a cor real renderizada (gradient rgba sobre o fundo) antes de comparar com
os limiares WCAG 2 AA — 4.5:1 de texto, 3:1 de fronteira de componente — e reporta a
lista de reprovados com o valor medido.

## Motor de navegação

Criar uma sessão isolada:

```bash
curl -X POST http://localhost:7860/api/v1/browser/sessions \
  -H "Authorization: Bearer $BROWSER_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"initial_url":"https://example.com"}'
```

A resposta fornece `session_id`. O cockpit mostra o noVNC interativo, uma captura da página e o Set-of-Marks; também é possível obter a árvore de acessibilidade Chromium (AXTree):

```bash
curl "http://localhost:7860/api/v1/browser/sessions/SESSION_ID/snapshot?include_screenshot=true" \
  -H "Authorization: Bearer $BROWSER_API_TOKEN"
```

As ações têm fallback de localizadores semânticos para CSS, timeouts e esperas de estado. Cliques por coordenadas relativas aceitam valores de `x` e `y` entre `0` e `1`. Ações potencialmente sensíveis criam uma aprovação de uso único, que expira após 5 minutos:

```bash
curl http://localhost:7860/api/v1/browser/approvals \
  -H "Authorization: Bearer $BROWSER_API_TOKEN"
```

A decisão é `POST /api/v1/browser/approvals/APPROVAL_ID/decision` com `{"approved":true}` ou `{"approved":false}`. O pedido inclui a origem, o controle alvo e a sessão. Se a página mudar antes da decisão, o controle não é ativado e a aprovação deixa de valer.

### Agent Browser: pesquisa e fluxos pausáveis

A pesquisa usa URLs de busca fornecidas pelo usuário; `{query}` é substituído com encoding URL. O worker visita as lojas em sequência, extrai produtos de JSON-LD e cartões visíveis (título, URL, preço, moeda e disponibilidade quando publicados) e mantém a sessão visível no noVNC. Exemplo:

```json
{"query":"fones bluetooth","stores":[{"name":"Loja A","search_url":"https://loja.example/search?q={query}"},{"name":"Loja B","search_url":"https://outra.example/busca/{query}"}],"max_results_per_store":5}
```

Para navegação orientada a objetivo, `POST /api/v1/agent-browser/goals` recebe `{"goal":"encontre o preço e a disponibilidade","initial_url":"https://loja.example/busca?q=produto","purchase_mode":false}` e o planejador Pollinations decide até 12 ações sem código arbitrário. Use `purchase_mode:true` para exigir aprovação humana antes de toda ação que altere o site.

Para operações de compra mais previsíveis, envie uma sequência curta de passos Playwright para `/api/v1/agent-browser/purchases`. O worker executa o fluxo em background e pausa **antes de cada ação que altere o site** (clique, tecla, preenchimento ou seleção); acompanhe a tarefa e responda em `POST /api/v1/agent-browser/tasks/TASK_ID/approvals/APPROVAL_ID` com `{"approved":true}` ou `{"approved":false}`. A lista existente do cockpit **Aprovações** também pode aprovar essas pausas. Recusar encerra os passos restantes; cada aprovação expira em 5 minutos. A automação não preenche dados de cartão/conta bancária, não contorna login/CAPTCHA e nunca declara uma compra concluída sem confirmação real da página. Digitação de credenciais de pagamento deve ser feita manualmente no browser visível. O status `completed` significa apenas que a sequência de passos terminou; `transaction_status` permanece `not_verified` até o usuário confirmar o resultado real no site.

O motor serve para explorar e pesquisar lojas ou companhias aéreas. Downloads são desativados, diálogos/popups descartados, e destinos locais/privados bloqueados. Sessões são isoladas, limitadas a duas por padrão e expiram após 30 minutos sem uso. A IA não conclui compras, pagamentos ou reservas sem decisão explícita no cockpit.

## Fase 4 — Huawei nova Y62 / Termux / EMUI 12

`huawei_node.sh` é o daemon local opcional do telefone (não roda dentro do container Hugging Face). Oferece `doctor`, `start|stop|restart`, `status [--json]`, `logs`, `wake-lock|wake-unlock`, `emui-help`, `install-service`, `install-boot` e `dial`. Quando configurado com origem HTTPS e token próprio, consulta a fila remota a cada 3 segundos, com logs de falha limitados a um aviso por minuto; a implementação é Bash + curl + jq, sem modelos neurais no aparelho. O estado/logs/ledger de idempotência ficam em `~/.local/share/giselle-mobile`; a configuração privada é `~/.config/giselle/huawei-node.env` (modo `0600`).

### Instalação no Termux

Instale Termux, Termux:API e Termux:Boot da mesma origem/conjunto de assinatura. No Termux:

```bash
pkg update
pkg install bash coreutils curl jq util-linux termux-api termux-services
# Copie huawei_node.sh para o telefone e, na pasta onde ficou:
chmod 700 huawei_node.sh
./huawei_node.sh config
./huawei_node.sh doctor
./huawei_node.sh install-service
./huawei_node.sh install-boot
./huawei_node.sh emui-help
```

Depois de instalar `termux-services`, feche e reabra o Termux uma vez para iniciar o supervisor runit. Abra Termux:Boot manualmente uma vez após instalar. Os comandos de boot e runit tentam manter o daemon após falhas/reboots, mas não impedem o Android/EMUI de matar o processo. Na EMUI 12, ajuste manualmente **Configurações → Bateria → Inicialização de aplicações** para Termux, Termux:API e Termux:Boot (desative gestão automática e habilite início automático, secundário e em segundo plano, conforme as opções existentes); exclua da otimização de bateria, se disponível, e mantenha Termux bloqueado em apps recentes. Os nomes variam por firmware/região. `emui-help` abre detalhes da aplicação Termux e imprime as dicas; o script não altera políticas privilegiadas nem desativa PowerGenie.

O wake-lock é parcial e solicitado/renovado com recuo quando falha. Ele ajuda a evitar suspensão da CPU, mas não mantém a tela ligada, não garante conectividade e não impede encerramento pelo fabricante. `status`/`logs` são diagnósticos locais; o watchdog e runit reiniciam o processo quando possível.

### Ponte autenticada com a nuvem

1. Configure no Hugging Face o Secret `HARDWARE_NODE_TOKEN` com pelo menos 32 caracteres aleatórios; mantenha exatamente o mesmo valor apenas no arquivo privado do Termux. Gere-o fora do chat, por exemplo com `python -c 'import secrets; print(secrets.token_urlsafe(48))'`.
2. No Termux, edite `~/.config/giselle/huawei-node.env`: `GISELLE_API_URL="https://SEU-SPACE.hf.space"` e `GISELLE_HARDWARE_TOKEN="TOKEN_GERADO"`. O URL precisa ser HTTPS e conter somente a origem.
3. Inicie o serviço. O nó envia long-poll de até 1 segundo e repete aproximadamente a cada 3 segundos; `/api/v1/hardware/status` marca online quando houve poll nos últimos 15 segundos.
4. No cockpit → Configurações → Nó Huawei, envie comandos. A tela pede confirmação explícita. Chamadas/toques/voz não são enfileirados se o nó estiver offline; pedidos sensíveis pendentes expiram em 30 segundos.

O endpoint de envio usa o `BROWSER_API_TOKEN`; o nó usa exclusivamente `HARDWARE_NODE_TOKEN`. O cockpit usa uma confirmação em duas etapas e envia um `client_request_id` aleatório para cada ação sensível; uma repetição de rede com o mesmo ID devolve o mesmo comando, não cria outro. `call`, `tap` e `speak` exigem `human_approved: true` no payload, e o telefone ainda exige opt-in local. Chamadas remotas exigem ambos `GISELLE_ALLOW_REMOTE_CALLS=1` e `GISELLE_ALLOW_DIRECT_CALL=1`; os dois vêm desligados por padrão. Toques requerem `GISELLE_ALLOW_REMOTE_TAPS=1` e um comando Android de entrada que funcione com as permissões do aparelho — Termux sem root pode receber `Permission denied`, o que aparece como falha. Voz local requer `GISELLE_ALLOW_REMOTE_SPEECH=1` e Termux:API.

O ledger local persiste IDs antes do efeito e suprime duplicatas; ligações e toques cujo ACK se perdeu **não** são repetidos automaticamente. Estado `completed` quer dizer que o comando local foi submetido, não que uma chamada conectou, um SIM foi selecionado ou o toque produziu o resultado esperado. A aplicação Android pode exigir acessibilidade/root para `input tap`; não elevamos privilégios nem contornamos permissões.

### Chamadas Movitel/TMcel — confirmação indispensável

O padrão `dial` abre o discador para revisão humana; após executar, confirme visualmente a operadora/linha e toque em **Ligar** no telefone. Mapeamento inicial no arquivo de configuração: Movitel=slot `0` (SIM 1), TMcel=slot `1` (SIM 2). Confira os cartões instalados em **Configurações → Dual SIM** e altere esses valores se necessário — essa associação não é detectada automaticamente.

```bash
./huawei_node.sh dial --sim movitel --number +258841234567 --confirm
./huawei_node.sh dial --sim tmcel --number +258821234567 --confirm
```

O `chooser` passa `com.android.phone.extra.slot` ao intent do discador como dica Huawei/OEM, mas o firmware pode ignorá-la; o driver nunca afirma que a operadora selecionada foi garantida. Não use a dica como substituto da confirmação visual. O modo direto é desligado por padrão e não fixa SIM: a chamada local CLI exige `GISELLE_ALLOW_DIRECT_CALL=1`, `--confirm` e confirmação interativa com a palavra `SIM`. Uma chamada remota exige também o clique explícito de aprovação no cockpit e `GISELLE_ALLOW_REMOTE_CALLS=1`; ainda assim, a Termux:API não oferece seletor portátil de assinatura e o Android pode usar a linha padrão. Chamadas podem ser cobradas. `termux-tts-speak` fala no dispositivo; Android não oferece, por esta ponte, garantia de encaminhar o áudio TTS ao uplink da chamada.

### Validação e limites

Testes locais: `bash -n huawei_node.sh`, `bash tests/test_huawei_node.sh`, `npm --prefix frontend test` e `python -m unittest discover -s tests -v`. A integração de IA usa um servidor OpenAI-compatible local de teste (inclui retry); não consulta o modelo Pollinations real. A suite cobre fila autenticada, aprovações, idempotência/expiração e APIs simuladas — **não** valida chamadas, wake-lock, runit, Termux:Boot, toque físico nem menus no aparelho. A execução real no nova Y62/EMUI 12 ainda precisa ser feita no dispositivo. A imagem Docker e o bundle do Space passaram a ser validados no CI (workflow **Validate Giselle**), não apenas localmente.

Nota sobre flake: `tests/test_server_core.py` e `tests/test_hardware_bridge.py` exercitam leases e filas com janelas reais de 1 segundo (`claim(timeout_seconds=1)`, expiração de lease). Sob contenção forte de CPU essas janelas podem estourar e um teste falhar isoladamente. Isso apareceu uma vez em máquina compartilhada (rodando `npm ci` em paralelo) e não se reproduziu em 7 execuções seguintes. Antes de tratar como defeito, rode `python -m unittest discover -s tests` isoladamente.

## Cockpit operacional e Espaços

No mobile, a navegação principal tem três abas: **Chat**, **Visor** e **Espaços**. O chat exibe um fluxo colapsável de eventos operacionais observáveis (pedido, gateway, gravação), não o raciocínio interno privado do modelo. Configurações mostra o estado do nó Huawei e comandos sensíveis com confirmação explícita. O cockpit possui manifest PWA e service worker com cache limitado ao shell/arquivos estáticos; chamadas `/api`, `/vnc`, `/docs` e endpoints de saúde nunca entram no cache. O Visor incorpora noVNC, e o controle por toque/teclado é feito no próprio canvas remoto; a máquina X e o contexto Chromium usam viewport 1280×720. O botão de ditado usa `SpeechRecognition`/`webkitSpeechRecognition` do navegador em `pt-BR` quando disponível. O reconhecimento pode depender do navegador e de serviço externo; não é wake-word contínua nem TTS de chamadas.

A fila Human-in-the-Loop congela ações sensíveis e mantém aprovação de uso único. Para cada pedido, o backend tenta capturar um JPEG limitado a 400 KB; a imagem é carregada apenas por endpoint autenticado, exibida no card e pode ser aberta no Visor. Se a captura falhar ou ultrapassar o limite, a aprovação continua válida sem imagem.

A aba **Espaços** gera mini-apps numéricos a partir de uma descrição; o chat também pode iniciar essa ação. O modelo retorna somente um schema validado (`sum`, `multiply`, `divide`, `per_person`, `currency_convert`); nada de JavaScript arbitrário vindo do modelo é executado. Cada espaço é renderizado como HTML/JavaScript fixo da aplicação dentro de um `iframe sandbox="allow-scripts"`, com CSP `default-src 'none'`, sem acesso ao mesmo domínio nem à rede. Labels usam `textContent`; valores atravessam `postMessage` com checagem de `event.source` e whitelist de campos; o pai armazena os dados no `localStorage` local. Isso não é um gerador de React arbitrário — é um motor calculador determinístico, isolado e seguro.

O nó Huawei oferece a ponte autenticada para ações GSM, TAP e TTS locais, mas ainda não faz diálogo de voz em tempo real dentro do uplink da chamada. O cockpit não tem monitoramento de preços, cron, IMAP/e-mail ou mineração de redes sociais. O ditado é apenas transcrição de entrada provida pelo navegador; não é wake-word contínua.

## Fase 5 — gerar e preparar o Hugging Face Space

`space_builder.py` monta uma pasta de deploy limpa com Dockerfile, Nginx, FastAPI, cockpit, driver móvel e metadata Hugging Face (`sdk: docker`, `app_port: 7860`). `bootstrap_giselle.py` é o lançador Python de um comando para instalação/verificações, testes, build e bundle; com `--archive caminho.tar.gz` cria um arquivo do bundle limpo. Não copia `.env`, `.git`, caches, dependências Node nem os diretórios de build — e também exclui `frontend/android/`, já que um Space Docker nunca roda Gradle (isso corta 53 arquivos / ~280 KB, incluindo o JAR do wrapper, de cada upload: o bundle passa de 83 para 30 arquivos). O mesmo caminho está no `.dockerignore` para manter pequeno o contexto de build local. A preparação funciona offline após dependências; a criação do Space no Hub e o upload são etapas autenticadas separadas.

Para executar o bootstrap completo (Python, npm, testes, build Vite e bundle Space):

```bash
./bootstrap.sh
# equivalente em Python; opcionalmente cria também um tar.gz do bundle
python3 bootstrap_giselle.py --archive build/giselle-space.tar.gz
```

Opções úteis no script Python: `--output /caminho/deploy`, `--title "Giselle"`, `--init-env` para criar `.env.local` local com segredos aleatórios (modo `0600`, não sobrescreve existente) e `--docker-build` para construir também a imagem local, se Docker estiver instalado. `--skip-install`, `--skip-tests` e `--skip-frontend` são atalhos para ambientes já preparados; o fluxo integral é o padrão. O gerador pode também ser executado sozinho:

```bash
python3 space_builder.py --output build/giselle-space --title Giselle
```

Em seguida, crie no Hugging Face um Space novo com SDK **Docker** e porta **7860**, envie o conteúdo de `build/giselle-space` e configure `VNC_PASSWORD` (8 caracteres ASCII permitidos) e `BROWSER_API_TOKEN` (mínimo 32 caracteres) em **Settings → Variables and secrets → Secrets**. Adicione `HARDWARE_NODE_TOKEN` se for conectar o telefone. O bootstrap não faz upload nem envia nenhum token/senha ao Hub. Para execução local da imagem usando as credenciais geradas, use `docker run --env-file .env.local -p 7860:7860 giselle:latest` após rodar `./bootstrap.sh --init-env --docker-build`.

O builder recusa diretórios de saída não vazios sem `--force`; com `--force` atualiza apenas arquivos gerenciados, preservando os demais arquivos da pasta. Não publica nem remove recursos remotos. Testes do bootstrap: `python3 -m unittest tests.test_bootstrap_giselle tests.test_space_builder -v`; validação completa: `./bootstrap.sh` ou `python3 bootstrap_giselle.py`.

## Configuração

A IA não requer chave paga: usa `https://text.pollinations.ai/openai`, com `qwen-coder` e `llama` permitidos por padrão. Variáveis opcionais: `POLLINATIONS_BASE_URL`, `POLLINATIONS_ALLOWED_MODELS` (separados por vírgulas), `POLLINATIONS_TIMEOUT_SECONDS`, `POLLINATIONS_MAX_RETRIES`, `POLLINATIONS_MAX_CONCURRENCY`, `CORS_ALLOW_ORIGINS`, `HARDWARE_NODE_TOKEN` (ativa a ponte Termux; mínimo 32 caracteres).

Configuração do browser: `BROWSER_API_TOKEN`, `BROWSER_HEADLESS` (padrão `false`), `BROWSER_MAX_SESSIONS` (2), `BROWSER_SESSION_IDLE_SECONDS` (1800), `BROWSER_NAVIGATION_TIMEOUT_MS` (25000), `BROWSER_ACTION_TIMEOUT_MS` (8000), `BROWSER_MAX_AX_NODES` (1200), `BROWSER_MAX_MARKS` (150) e, opcionalmente, `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. Persistência da agenda: `GISELLE_STATE_DIR` (sem ele, usa `/data` se existir e for gravável; caso contrário a agenda vive só em memória). `DISPLAY` usa `:99` no contêiner.

A imagem instala a versão de Chromium correspondente ao Playwright durante o build. A disponibilidade da IA depende do gateway público Pollinations.
