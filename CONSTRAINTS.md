# Critérios de liberação

Status inicial: BLOQUEADO. Estes são critérios de aceitação, não capacidades já aprovadas.

| Área | Evidência obrigatória |
|---|---|
| Compatibilidade | Todos os testes anteriores passam, sem skips ou remoção de assertions |
| Autonomia | 3 ciclos reais completos com plano, revisão, correção e veredito estruturado; zero intervenção após iniciar; reinício em etapa intermediária |
| Rede | 3 processos em pelo menos 2 máquinas, sem coordenador obrigatório; desconexão/reconexão; replay sem duplicar efeito |
| Memória | Histórico versionado, recuperação e busca com separação por contexto; conflito de versão rejeitado |
| Segurança | mTLS válido/inválido, RBAC negativo, limite de carga, kill switch; plugin hostil não lê segredo/arquivo externo nem alcança rede não autorizada |
| Persistência | Segundo proprietário de banco rejeitado, backup restaurado e integrity_check ok; transições atômicas; retomada sem repetir efeitos incertos |
| Provedores | Chamada real por conector anunciado, modelo/sessão/uso registrados; indisponível não conta como aprovado |
| Carga | 1000 tarefas locais, 16 clientes concorrentes, nenhuma perda ou duplicação; p95 e RSS registrados (limiares operacionais dependem do hardware) |
| Operação | Instalação e testes Windows/Linux/macOS na CI; runbook de rollback, rotação e recuperação |

Não reduzir esses critérios para obter aprovação. Nenhum teste de transporte com echo comprova inferência. Evidências devem identificar commit, comando, horário e ambiente. Análise externa de segurança e teste em duas máquinas permanecem gates de liberação, mesmo quando testes locais passam.
