# Segurança do InterMesh

**Estado: alpha (0.1.0-alpha).** Projetado para uso **local e em ambiente confiável**. Não use como fronteira de segurança entre inquilinos, nem exposto à internet sem proxy TLS/mTLS próprio. Este documento descreve o que foi verificado e o que **não** foi; nenhuma versão é "100% segura".

## Como reportar uma vulnerabilidade

Use o **relato privado de vulnerabilidades do GitHub** (aba *Security → Report a vulnerability* do repositório). Não abra issue pública com detalhes de exploração. Descreva versão, passos de reprodução e impacto. Responderemos o quanto antes; é um projeto mantido sem SLA.

## Ativos e fronteiras

| Ativo | Onde fica | Proteção |
|---|---|---|
| Tokens de acesso | variáveis de ambiente (nunca em `config.json`) | mínimo de 32 caracteres, comparação em tempo constante, revogação e rotação revalidadas inclusive em fluxos SSE e após ler o corpo da requisição |
| Prompts e resultados | SQLite local | texto em claro: proteja o diretório com ACL e criptografia de disco; eventos não carregam prompts nem tokens |
| Repositórios Git | worktrees isolados | nomes e caminhos validados, `GIT_LITERAL_PATHSPECS`, sem hooks, sem drivers externos de diff, escrita só com política explícita |
| Credenciais de provedores | ambiente do operador | adaptadores CLI recebem apenas as variáveis listadas em `env` |

Fronteiras: listener HTTP (loopback por padrão; remoto exige mTLS), MCP via stdio, adaptadores/plugins, CLI de provedores, Git.

## O que foi verificado

- Suíte automatizada (inclui `test/security.test.mjs`): variantes de autenticação, desvio de autorização por variações de URL, escopo por contexto, corpos hostis, poluição de protótipo, UTF-8 fragmentado, injeção por metacaracteres de shell no prompt, vazamento em erros/eventos, teto de streams SSE, limite de taxa, conector HTTP (redirect, remoto, tamanho), Git (nomes, caminhos, pathspec, symlink, refs), schemas MCP e limite de linha no stdio.
- `scripts/fuzz.mjs`: fuzzer determinístico por semente sobre rotas HTTP, validação MCP, veredito e configuração.
- Análise estática com Semgrep (JavaScript, Node, secrets): sem achados no núcleo.
- Revisão independente por outro agente (Codex, somente leitura, via InterMesh): 8 achados (3 altos), **todos reproduzidos por teste e corrigidos**. Limite honesto: a revisão foi estática e feita por modelos de IA; não substitui pentest humano independente.

## Limitações conhecidas (fora do modelo de ameaças ou não comprovadas)

- **Plugins e adaptadores são código local confiável**, com os privilégios do serviço; não são sandbox. Quem edita a configuração controla a máquina.
- Quem possui o token administrativo é totalmente confiável. Não há isolamento multi-inquilino.
- O backend de contêiner (`kind: container`) existe, mas **não foi comprovado** em runtime real.
- Sem exatamente-uma-vez para efeitos externos de plugins: tarefas interrompidas não são reexecutadas automaticamente.
- HTTP simples só em loopback. Exposição remota exige TLS mútuo e proxy/limites do operador.
- MCP e A2A são perfis parciais, sem suíte oficial de conformidade. Integrações com Claude Code, Codex, Qwen etc. são **alvos**, não certificadas.
- Prompts de um agente par são **dados não confiáveis**; o InterMesh nunca os executa como comando, mas o agente que os recebe pode ser influenciado por eles. Mantenha ferramentas de escrita em worktrees isolados e revise os diffs.
- Auditoria no mesmo SQLite do serviço: não resiste a comprometimento do host.

## Boas práticas de operação

Um processo, usuário e banco por domínio de confiança; tokens gerados aleatoriamente e fora de repositórios; `INTERMESH_TOKEN` com 32+ caracteres; revise `config.json` antes de habilitar adaptadores CLI; não rode dois serviços sobre o mesmo banco.
