# Redesign visual da Giselle

## Direção

A interface mantém a identidade escura do cockpit, mas troca o preto/neon técnico por uma superfície **mineral noturna**: carvão esverdeado, cartões em ardósia, violeta suave para identidade e verde-água para estados conectados. Tipografia de leitura usa sans-serif; títulos adotam serif editorial para separar conteúdo de controlos. Animação fica reservada a feedback de estado e movimento já existente, respeitando `prefers-reduced-motion`.

A hierarquia da tela inicial agora começa pela tarefa — “O que vamos resolver hoje?” — e explica o fluxo sem prometer execução automática: pesquisa, organização e preparação com revisão da pessoa antes de ações externas. Os indicadores da barra lateral foram ajustados para refletir servidor/navegador em vez de custo ou modelo presumidos. O status usa apenas o endpoint de saúde existente; não garante disponibilidade do provedor de IA.

## Onde ver

- `frontend/src/App.jsx`: apresentação inicial, nomes e status mais claros, atalhos para rotina, e revisão humana explícita.
- `frontend/src/styles.css`: nova camada de tokens, hierarquia, superfícies, tamanhos de toque e ajustes mobile, sem trocar framework nem remover fluxos existentes.
- `frontend/index.html` e `frontend/public/manifest.webmanifest`: nome, descrição e cores de apresentação do app.

## Skills importadas para este projeto

Todas as skills válidas reconhecidas pelo instalador nos oito repositórios com ficheiros `SKILL.md` foram copiadas para `.agents/skills/`. Os 467 manifestos, commits e hashes de instalação estão registados em `skills-lock.json`.

| Repositório | Skills instaladas |
| --- | ---: |
| `anthropics/skills` | 18 |
| `emilkowalski/skills` | 21 |
| `jakubkrehel/skills` | 17 |
| `MengTo/Skills` | 296 |
| `mblode/agent-skills` | 30 |
| `hueyexe/frontend-agent-skills` | 9 |
| `yassirHam/frontend-skills` | 67 |
| `vercel-labs/agent-skills` | 9 |
| **Total** | **467** |

Para manter a cópia deste projeto abaixo do limite de artefactos, foram excluídos ficheiros binários de demonstração (imagens, áudio e vídeo); os `SKILL.md` e os restantes ficheiros de texto/código foram preservados. Por isso, algumas skills de demonstração visual podem não ter os seus media de exemplo e o verificador da CLI assinala essas pastas como modificadas localmente. O upstream `MengTo/Skills` contém mais 14 ficheiros com `SKILL.md` que a CLI não aceita devido a frontmatter YAML inválido; não alterei os originais para os forçar.

`finfin/awesome-frontend-skills` e `Akshat96af/frontendskills` não têm `SKILL.md` com manifesto válido; são listas/coleções e não pacotes instaláveis por essa CLI. O último caminho foi interpretado sem o espaço da mensagem. A auditoria remota das fontes foi omitida pelo instalador devido ao limite de consultas da API do GitHub. Os ficheiros são instruções/conteúdo de referência; não executei scripts externos, e essas instruções permanecem subordinadas às salvaguardas do projeto.

## Verificação

`npm test --prefix frontend`, `npm run build --prefix frontend`, JSON do manifesto e `git diff --check` passaram após as alterações visuais. A pré-visualização Vite foi iniciada para avaliação no browser. Ainda não foi possível confirmar capturas com Playwright neste ambiente nem executar o APK num aparelho Android real; não declarar teste visual em hardware.
