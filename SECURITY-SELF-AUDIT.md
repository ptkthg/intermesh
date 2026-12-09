# SECURITY SELF-AUDIT — InterMesh

> **Nota:** as referências a poc/two-host/ e poc/runs/ neste documento apontam para registros de execução locais que não foram publicados neste repositório. Eles ficam como histórico da época; os testes atuais estão em test/.

**Natureza:** autoauditoria interna por leitura de código + verificação por execução. **NÃO é auditoria independente** — o gate `security` do readiness permanece `blocked` até auditoria externa real. Data: 2026-12-06. Ambiente: Windows 10.0.26200 / Node v24.19.0. Auditor: sessão Qwen Code (principal engineer pass), mesma linhagem de agentes que construiu o código — conflito de interesse declarado.

## Metodologia

1. Leitura linha a linha de todos os módulos (`core`, `collaboration`, `ownership`, `access`, `transport`, `container`, `autonomy`, `decisions`, `workflow`, `cli`, `discovery`, `git`, `connectors/*`).
2. Verificação por execução: suíte de mais de 80 testes (número vigente em `evidence/gate-regression.json`; inclui regressões de segurança dedicadas) + harness P2P dois-OS com mTLS (`poc/two-host/`) + carga (`npm run load`).
3. Cadeia de suprimentos: `package.json` sem dependências — superfície externa é apenas o runtime Node (v24.19.0) e, para o harness, OpenSSH/OpenSSL do sistema. `npm audit`: não aplicável (zero deps).

## Controles verificados (com evidência de teste)

| Controle | Implementação | Evidência |
|---|---|---|
| Autenticação | Bearer por variável de ambiente (`tokenEnv`), comparação `timingSafeEqual` (sem timing attack); segredo nunca logado — apenas o NOME da variável aparece em eventos/logs | testes core/hardening |
| Revogação | Tabela persistente `revoked`; `POST /admin/revoke` e `/admin/reinstate` (permissão admin); checagem antes do rate limit; sobrevive a restart | `test/access.test.mjs` (novo) |
| Rotação | Segredo lido do ambiente POR REQUISIÇÃO — atualizar a variável invalida o token antigo imediatamente, sem restart | `test/access.test.mjs` (novo) |
| RBAC | Matriz fixa rota→permissão (`read/submit/execute/admin/peer`); identidades com escopo de contextos; admin exige token primário | `test/access.test.mjs`, `test/hardening.test.mjs` |
| Transporte remoto | Host não-loopback exige TLS; mTLS com `requestCert`+`rejectUnauthorized`; TLS mínimo 1.2; peering exige CA+cert+key; `publicUrl` validado contra o esquema ativo | `test/tls.test.mjs` |
| Limites de corpo | Requisição: 64 KiB (handler, ambos transportes). Resposta cliente: 1 MiB (`readJsonLimited`, mTLS e HTTP comum — HTTP comum corrigido nesta passagem) | `test/transport.test.mjs`, `test/core.test.mjs` |
| Injeção SQL | 100% prepared statements em todos os módulos; nenhum concatenamento de SQL com entrada | leitura de código |
| Rate limiting | Por principal autenticado (janela fixa), antes do parse de corpo em POST | `test/access.test.mjs` |
| Admissão | Quota de fila e pausa persistida; replay idempotente reconhecido antes da quota; transições transacionais | `test/hardening.test.mjs`, `test/recovery.test.mjs` |
| Kill switch | `POST /admin/kill` mata processos controlados (árvore inteira no Windows; limitação POSIX documentada) e bloqueia novas admissões | `test/hardening.test.mjs` |
| Isolamento de adapters | CLI: comando vem apenas de config confiável (nunca do payload da tarefa). Módulo: com `requireIsolation:true` o hub recusa `module` e `cli`; sem essa opção o módulo roda no processo do hub (confiança total). O backend de contêiner existe, mas ainda não tem teste de execução real (previsto no marco M1) | `test/core.test.mjs`, `test/operations.test.mjs` |
| Propriedade de banco | Owner lock exclusivo via `O_EXCL`; recuperação de lock stale é manual e conservadora (sem roubo automático de lock) | `test/recovery.test.mjs` |
| Agent card | Esquema anunciado segue o transporte real (https com TLS); endereço anunciado = autoridade usada pelo cliente (`Host`), nunca wildcard `0.0.0.0` — corrigido nesta passagem via harness P2P | `test/hardening.test.mjs`, evidence two-host |

## Achados corrigidos nesta passagem

1. **Agent card anunciava endereço inalcançável com bind wildcard** (`https://0.0.0.0:PORT/a2a`) — encontrado pelo harness two-host em execução real. Corrigido: usa `publicUrl` ou o `Host` da requisição.
2. **Revogação inexistente** — credencial comprometida só podia ser removida com restart e edição de config. Implementado `revoked` persistente + endpoints admin.

## Riscos remanescentes (aceitos/documentados, não corrigidos)

- **Sem proteção contra connection flooding** além do rate limit por principal (um cliente não autenticado pode consumir sockets até `requestTimeout`).
- **Streams SSE ilimitados por principal** — cada conexão segura um socket; sem teto dedicado.
- **`killTree` é best-effort em POSIX** (documentado no código): netos de processo podem sobreviver.
- **Rotação manual**: não há recriptação automática nem IdP empresarial; rotação = atualizar variável de ambiente + revogar a antiga.
- **Lock stale exige intervenção manual** por design (trade-off conservador contra PID reuse).
- **Zero-deps é uma fotografia**: qualquer dependência futura exige política de supply chain (lockfile audit, provenance).

## Bloqueios de infraestrutura registrados (não são achados de código)

- Inbound direto do WSL para o Windows bloqueado pelo Windows Defender Firewall — configuração de máquina proibida pela CONSTRAINTS; perna Kali→Windows do teste P2P validada apenas via túnel `ssh -R` em nível de transporte (HTTP simples), não através do stack mTLS completo. Evidência: `poc/two-host/evidence-*.json`.
- Docker Desktop não inicia neste host (`Docker is unable to start`) — isolamento de plugins por contêiner implementado e testado em nível de política (testes unitários), nunca executado em runtime Docker real.
- CI multiplataforma: workflow `.github/workflows/intermesh.yml` presente; execução em provedor externo registrada no readiness após push.
