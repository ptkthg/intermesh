# Operação e módulos de colaboração

Os comandos e instaladores do README continuam válidos. Execute `node cli.mjs doctor config.example.json` para inspecionar candidatos locais. Nada é habilitado apenas por estar instalado. O teste local encontrou Claude, Codex e launcher Cursor; O `doctor` lista o que existe no PATH de cada máquina; na do mantenedor, Qwen, Gemini, Kimi e Ollama estão instalados, mas só Claude e Codex têm chamada real verificada. Instalação de Cursor não demonstra existência de uma API de agente headless.

## Conectores

`connectors/examples.json` contém configurações opt-in para CLI Claude, CLI Codex, Ollama e APIs com contrato chat/completions. Copie apenas os conectores autorizados para `adapters`, configure caminhos absolutos, modelo, credenciais e diretório restrito. Exemplos não são integrações certificadas. `.cmd`/`.bat` não são executados por shell implicitamente: no Windows prefira o executável nativo ou `node` com caminho do entrypoint JS.

Qwen, Gemini, Kimi e Cursor podem consumir MCP quando suportado pela versão instalada ou usar o adaptador CLI com wrapper explícito. Não há flags inventadas para produtos não verificados. Fontes verificadas: [Claude headless](https://code.claude.com/docs/en/headless), [Codex não interativo](https://learn.chatgpt.com/docs/non-interactive-mode), [Ollama generate](https://docs.ollama.com/api/generate).

## Ferramentas

MCP expõe discover, discover_local, delegate, task, negotiate, cross_review, message, memory, git e workflow. Qualquer cliente capaz de usar esse perfil MCP pode interpretar linguagem natural e chamar essas ferramentas. O InterMesh não finge compreender linguagem sem um modelo: o cliente faz a tradução de intenção para parâmetros estruturados.

CLI genérica: `node cli.mjs call config.json FERRAMENTA JSON`. Em PowerShell, prefira usar MCP ou passar JSON com o escaping adequado à versão do shell.

- negotiate: `{context, tasks:[{prompt,capability}]}`. Unidades explícitas são distribuídas a skills compatíveis, com proposta e aceite no receptor. Sem candidato, retorna unassigned. Não decompõe semanticamente uma solicitação sozinho.
- cross_review: `{context,diff,reviewers:[{peer,adapter},{peer,adapter}]}`. Contexto estável produz chaves idempotentes. Resultados são texto não confiável; inspeção e testes continuam necessários.
- message: `{gateway,peer,context,text}`. Gateway é o par configurado no cliente, peer é o destino autorizado no gateway. A outbox persiste antes do envio.
- memory: `{peer,context,key,value,version}`. Versão 0 cria; escritas posteriores exigem versão atual. GET `/memory?context=...&key=...` recupera.
- git: `{operation,id,...}`. Operações create/status/diff/commit/merge. Commit exige message e files explícitos; merge exige ref. Configure `git: {repo: CAMINHO, root: DIRETORIO_WORKTREES, allowWrite: true}`. Por padrão, escrita é negada. Esses poderes são locais ao processo MCP, não expostos pelo HTTP.
- workflow: `{peer,operation,...}`. A máquina de estados durável agora tem rotas HTTP autenticadas no par (`POST /workflows`, `POST /workflows/record`, `GET /workflows?id=...`), restritas à permissão admin. `create {id,goal}` é idempotente: replay retorna o estado atual. `record {id,stage,evidence}` exige `{artifact,taskId}` nas etapas de trabalho e veredito JSON `{verdict,reasons,evidence}` em validate; replay de etapa ultrapassada é rejeitado. `status {id}` retorna estado e decisões. Isso expõe a máquina de estados; NÃO é um ciclo autônomo real — execução e verificação independente continuam a cargo de quem orquestra.

O fluxo de conflitos é assistido: merge retorna caminhos conflitantes; obtenha diff, envie para revisores e aplique a correção em worktree com uma ferramenta autorizada. Não existe aprovação automática baseada apenas no parecer de outro modelo.

## Segurança e observabilidade

`credentials: [{tokenEnv: "TOKEN_READ", permissions: ["read"]}]` adiciona token restrito. Permissões possíveis: read, message, memory, negotiate, execute. O token primário conserva administração para compatibilidade. Não compartilhe token primário entre domínios de confiança.

**Rotação**: o segredo é relido do ambiente a cada requisição — atualizar o valor da variável invalida o token antigo imediatamente, sem restart. **Revogação**: `POST /admin/revoke {"tokenEnv":"NOME"}` bloqueia a credencial de forma persistente (sobrevive a restart; checagem ocorre antes do rate limit); `POST /admin/reinstate {"tokenEnv":"NOME"}` reverte. Ambos exigem permissão `admin`. Revogar o `tokenEnv` primário trava a administração até um `reinstate` por restart com nova variável — use com cuidado. Autoauditoria documentada em SECURITY-SELF-AUDIT.md; **não substitui** auditoria independente (gate de produção permanece bloqueado).

GET autenticado `/metrics` retorna tarefas por estado, outbox e workers ativos. GET `/events` produz SSE de eventos persistentes, aceita Last-Event-ID ou `?after=N`. Eventos não contêm prompts e agora registram também a transição `working` no claim. GET `/messages?context=ID` retorna até 1000 mensagens. A identidade recebida é derivada da credencial, não do remetente declarado no payload.

A configuração é validada antes de abrir o banco ou carregar plugins: token, concorrência, rate limit, host/TLS, `publicUrl` (o esquema anunciado deve corresponder ao transporte), adapters e peers inválidos falham sem tomar o owner lock. O transporte HTTP comum do cliente limita respostas a 1 MiB, como o caminho mTLS já fazia. Replay idempotente legítimo continua recuperando a tarefa existente mesmo com admissão pausada ou fila cheia; só trabalho novo recebe 503. `POST /admin/kill` encerra o agendamento, mata filhos CLI/contêiner rastreados (árvore completa no Windows via `taskkill /T /F`; em POSIX apenas o filho direto recebe SIGKILL, sem garantia sobre descendentes), marca tarefas `working` como `interrupted` e persiste a pausa. Plugins module rodam no processo e não podem ser mortos à força; apenas filhos que registrarem via `control.track` são encerrados. Retomar execução exige reiniciar o serviço.

Retentativas usam backoff de até 60 segundos e dead-letter após oito tentativas. Reinício retoma itens pendentes. Tarefas working tornam-se interrupted porque repetir uma execução pode duplicar efeitos externos. Transições de memória, mensagens, outbox, propostas e claim gravam estado e evento na mesma transação SQLite. Faça backup consistente via mecanismo SQLite, controle ACL, retenção e supervisione um processo por banco.

**Rate limit e clientes que fazem polling**: o padrão `120 req/60s` por principal usa janela fixa — um orquestrador que consulta tarefas a cada 500 ms esgota o limite na transição entre etapas (observado em execução real como `Peer HTTP 429` no harness PoC). Para clientes de polling intenso, aumente `rateLimit.requests` na config do par ou aplique backoff no cliente ao receber 429.

## Validação

`npm test`: integração HTTP entre pares, autenticação/autorização, outbox, CAS de memória, negociação exclusiva, processo MCP stdio, stdin de CLI sem shell, recuperação SQLite em disco, Git real com worktree/commit/conflito e dispatch paralelo de revisão. Echo é fixture de transporte; não representa IA real. Nenhum fornecedor externo foi chamado durante os testes.

O workflow `ci.yml` executa esses testes em Windows, Linux e macOS a cada envio. Os testes foram executados localmente somente em Windows; instaladores em outros SOs ainda dependem da CI.
