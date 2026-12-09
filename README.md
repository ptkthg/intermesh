# InterMesh

Serviço **open source** (Apache-2.0) que liga agentes de IA entre si como pares: um agente delega uma tarefa a outro por HTTP autenticado ou MCP, e o resultado fica gravado para ser consultado depois. Node.js 24+, SQLite nativo, **nenhuma dependência de runtime**.

> **Estado: alpha (0.1.0-alpha).** Para uso local, em ambiente confiável. Não é produto pronto para produção, não isola inquilinos e não tem certificação MCP/A2A. Leia [SECURITY.md](SECURITY.md) antes de usar.

## O que faz

- Delegação assíncrona de tarefas entre pares (subconjunto A2A 0.3 e MCP `2025-06-18` por stdio).
- Mensageria persistente com novas tentativas, eventos SSE, memória versionada com controle de concorrência.
- Permissões por operação e por contexto, revogação e rotação de credenciais, mTLS para exposição remota.
- Worktrees Git isolados, revisão cruzada entre agentes e workflows (plano → implementação → revisão → validação) que só concluem com **evidência verificável**.
- Claude Code, Codex, Qwen, Gemini, Kimi, Cursor e Ollama são **alvos de integração**; nenhum é certificado. Você configura os adaptadores.

## Início rápido

Requisitos: Node.js 24 ou superior.

```bash
git clone https://github.com/ptkthg/intermesh && cd intermesh
cp config.example.json config.json          # PowerShell: Copy-Item config.example.json config.json
export INTERMESH_TOKEN=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
node cli.mjs serve config.json              # PowerShell: $env:INTERMESH_TOKEN = node -e "..."
```

Em outro terminal, com o mesmo `INTERMESH_TOKEN`:

```bash
node cli.mjs discover config.json
node cli.mjs send config.json local echo "Revise este plano"
node cli.mjs get config.json local <ID_RETORNADO>
npm test
```

O adaptador embutido `echo` serve para testar o encanamento sem nenhum provedor. `node cli.mjs help` lista todos os comandos; `--version` mostra a versão.

## Usar por MCP

Configure no cliente MCP um servidor stdio: `command: node`, `args: [<caminho>/cli.mjs, mcp, <caminho>/config.json]`, com o token no ambiente. Ferramentas: `discover`, `delegate`, `task`, `negotiate`, `cross_review`, `message`, `memory`, `git`, `workflow`, `discover_local`. O modelo do próprio cliente interpreta o pedido; o InterMesh não embute outro modelo.

## Adaptadores

- **CLI**: `{"kind":"cli","command":"/caminho/exe","args":[],"inputFormat":"text","env":["VARIAVEL"],"timeoutMs":60000}`. Sem shell; o prompt vai pelo stdin; só as variáveis de `env` são repassadas; saída limitada a 1 MiB.
- **Módulo**: `{"kind":"module","path":"./plugin.mjs"}` exportando `execute(task, options)`. É código local confiável, **não** sandbox.
- **HTTP de modelo** (`connectors/http.mjs`): Ollama ou API compatível com chat; HTTPS obrigatório fora do loopback, sem redirects.
- Exemplos em `connectors/examples.json`. Para pares bidirecionais, liste os nós em `peers`.

## Segurança em resumo

Escuta só em loopback (remoto exige mTLS); tokens ≥ 32 caracteres fora do arquivo de configuração; sem shell; limites de corpo, saída, streams e taxa; 70+ testes incluindo adversariais, fuzzer determinístico (`node scripts/fuzz.mjs`), análise estática e revisão independente por outro agente. **Isso reduz risco, não o elimina.** Detalhes, limites e como reportar vulnerabilidades: [SECURITY.md](SECURITY.md).

## Limitações

Sem multi-inquilino; plugins são confiança total; backend de contêiner não comprovado; sem exatamente-uma-vez para efeitos externos; MCP/A2A parciais. Documentos de operação e histórico de auditorias estão em `OPERATIONS.md`, `PRODUCTION-RUNBOOK.md` e `CONSTRAINTS.md`.

## Desenvolvimento

`npm test` · `npm run check` · `node scripts/fuzz.mjs 500 1` · `node scripts/site-check.mjs site`. Veja [CONTRIBUTING.md](CONTRIBUTING.md). Licença: [Apache-2.0](LICENSE).
