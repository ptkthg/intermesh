# Changelog

## 0.1.0-alpha
Primeira publicação. Hub de agentes com HTTP/A2A (subconjunto) e MCP stdio, SQLite durável, mensageria com retries, memória versionada, permissões por operação e contexto, worktrees Git, revisão cruzada, workflows com evidência verificável, mTLS.

Endurecimento antes da publicação: revogação encerra SSE e é revalidada após ler o corpo; `tasks/get` exige leitura; replays não vazam resultado a quem não pode ler; pathspec literal no Git; histórico de memória e mensagens paginados; limite de linha no MCP; handler nunca rejeita; schemas não aceitam chaves herdadas do protótipo; erros de spawn sem caminhos; fuzzer e 70+ testes.
