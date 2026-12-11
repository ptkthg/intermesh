# Operação da versão 0.2

**Liberação bloqueada.** `npm run release:check` deve falhar nesta versão. Os critérios em CONSTRAINTS.md e o inventário readiness.json não autorizam afirmar prontidão com testes locais apenas. Desde o M0, o `release-check` recalcula cada gate a partir de evidência com proveniência (`evidence/gate-*.json`, gerada por `scripts/readiness.mjs`); o campo `status` escrito à mão não aprova nada.

## Executar verificações

- `npm test`: a suíte tem hoje mais de 80 testes; o número vigente, o commit e o run do CI ficam em `evidence/gate-regression.json` (a execução de 2026-12-06 em Windows, com 26 testes, é histórica). A continuação Qwen adicionou 7 testes de regressão (validação de configuração antes do owner lock, replay idempotente sob pausa/quota, esquema do Agent Card, limite de resposta HTTP, kill switch, workflow via HTTP) e **não conseguiu executá-los na própria sessão** (harness em safe-mode sem ferramenta de shell); a suíte estendida precisa ser reexecutada antes de qualquer alegação de verde.
- `npm run load`: 1000 tarefas echo / 16 clientes; resultado em evidence/load.json. O banco desse benchmark é em memória.
- `npm run release:check`: enumera requisitos ainda não aprovados e retorna código 1.
- Teste TLS exige OpenSSL; no Windows usa a distribuição do Git em `C:/Program Files/Git/usr/bin/openssl.exe`. Gere certificados só para testes; não reutilize essa identidade única de teste em produção.

## Políticas

Credenciais adicionais podem ter `contexts: ["projeto-a"]`. Omissão preserva acesso global por compatibilidade. Principais restritos precisam informar contexto explícito ao enviar tarefas; não podem acessar stream global de eventos ou métricas. Permissões continuam read/execute/message/memory/negotiate/admin. Token primário é administrador: reserve ao operador. Não há integração de IdP, OAuth ou rotação automatizada.

`rateLimit: {requests:120,windowMs:60000}` é o padrão por identidade autenticada. `maxQueued:1000` limita tarefas submitted + working. Limites não constituem quota de banco, defesa completa contra DDoS ou isolamento de CPU.

POST `/admin/pause` com `{paused:true}` persiste pausa de admissão e agendamento. Retomar: `{paused:false}`. Replay idempotente legítimo (mesma chave, mesmo conteúdo) continua retornando a tarefa existente mesmo com admissão pausada ou fila cheia; apenas trabalho novo recebe 503.

POST `/admin/kill` com `{}` é o kill switch de execução: interrompe o agendamento, encerra filhos diretos CLI/contêiner rastreados (árvore completa no Windows via `taskkill /T /F`; em POSIX somente o filho direto recebe SIGKILL, sem garantia sobre descendentes), marca tarefas `working` como `interrupted` e persiste a pausa de admissão. Plugins `module` executam no processo do serviço e não podem ser interrompidos à força; apenas subprocessos que o plugin registrar via `control.track` são encerrados. Não rotule como kill switch completo de processo: para emergência total use também o supervisor do SO. Retomar execução exige reiniciar o serviço; depois investigue efeitos externos antes de recuperar tarefas interrupted.

## TLS

Servidor: `tls: {keyFile,certFile,caFile}`; `host` remoto exige TLS. O servidor exige certificado cliente confiável e token de aplicação. Par: `tls: {keyFile,certFile,caFile}` no objeto de configuração do peer. Arquivos devem ter ACL restrita, nunca ser colocados no repositório. TLS mínimo 1.2; verificação de certificado permanece habilitada. Não há mapeamento de certificado para principal, revogação operacional automatizada ou prova de rotação.

## Execução protegida

`requireIsolation:true` rejeita adapters module/cli antes de importá-los. Adapter container exige `image` com digest sha256 e imagem já presente; não faz pull implícito. Executa como UID 65534, sem rede, filesystem read-only, sem mounts de host, sem capacidades Linux, no-new-privileges, limites de memória/CPU/PIDs e tmpfs limitado. Nenhuma credencial é passada. O protocolo é JSON de tarefa no stdin e texto no stdout.

O backend não foi executado nesta máquina: Docker Desktop retorna “unable to start”. Testes aprovados provam somente rejeição de execução sem isolamento, **não resistência do contêiner a escape**. Esse backend sem rede serve a plugins offline; não resolve a autenticação de CLIs cloud dentro do contêiner. Não altere para execução local irrestrita quando Docker falhar.

## Dados, histórico e recuperação

O banco tem arquivo adjacente `.owner`, criado exclusivamente. Segunda abertura é rejeitada. Shutdown normal remove o arquivo. Após crash, pare o serviço e confirme no SO que o proprietário não está vivo antes de remover o lock específico; não há roubo automático de lock ou garantia distribuída sobre filesystem de rede. Não use dois nós com o mesmo banco.

`await store.backup(novoCaminho)` usa backup SQLite e recusa destino existente. Para rollback, pare o serviço, preserve o banco atual e seus sidecars como evidência, restaure o snapshot em **novo caminho**, execute `PRAGMA integrity_check` e aponte a configuração para ele. Não copie somente `.db` de um banco WAL ativo. Verifique efeitos remotos antes de repetir tarefas: snapshot não desfaz ações em provedores/Git.

GET `/memory/history?context=...&key=...` consulta versões; GET `/memory/search?context=...&q=...` faz busca textual restrita a contexto. É retrieval lexical simples, não embeddings, ranking semântico ou pipeline RAG completo. Versões históricas são mantidas por triggers SQLite.

## Autonomia

`autonomy.mjs` fornece Workflow persistente e runWorkflow com callbacks de execução autorizada e verificação independente. Etapas: plan → implement → review → validate → correct, com até 5 correções configuráveis. Cada etapa tem chave estável para retomada; decisões e transições são transacionais. Plano estruturado rejeita ciclos e capabilities fora de allowlist; validação requer JSON com verdict/reasons/evidence. Não usa regex permissiva para aprovar texto livre.

O motor agora tem integração HTTP autenticada (`POST /workflows` com create idempotente, `POST /workflows/record`, `GET /workflows?id=...`, permissão admin) e ferramenta `workflow` no CLI/MCP (operações create/record/status). Isso é acesso remoto à máquina de estados durável, não um ciclo autônomo real: execução e verificação independente continuam com quem orquestra. O callback verify de runWorkflow deve conferir evidências reais; identificadores declarados pelo modelo não bastam. Não há demonstração de três ciclos reais sem intervenção com esta versão. A PoC anterior e suas falhas continuam preservadas.

## Pendências de arquitetura

RAG semântico, discovery federado, reserva distribuída de capacidade, retomada automática de crashes, mapeamento certificado/IAM, auditoria imutável externa, tracing distribuído, custos padronizados, quota de disco e conectores adicionais reais permanecem incompletos. Cancelamento de árvores de processo é parcial: Windows usa `taskkill /T /F`, POSIX encerra apenas o filho direto; aplica-se só a filhos rastreados pelos adapters CLI/contêiner/plugins que usem `control.track`, e ainda não foi verificado por execução de teste nesta máquina. Os protocolos MCP/A2A continuam nos perfis anteriores, sem certificação. As integrações reais já comprovadas são apenas as da PoC anterior; exemplos de API não são certificação de DeepSeek, Gemini ou Kimi.

Referências técnicas consultadas: https://nodejs.org/api/sqlite.html e https://nodejs.org/api/tls.html . A compatibilidade efetiva foi verificada no Node 24.19.0 local; a documentação pública consultada também descreve versões mais recentes.
