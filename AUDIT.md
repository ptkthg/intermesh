# Auditoria e evolução

Baseline: 3 testes aprovados antes de qualquer alteração. Preservados Store, serve, request, adaptadores module/cli, CLI send/get/discover, MCP e A2A legado. Migrações criam tabelas adicionais sem remover dados anteriores.

| Lacuna original | Implementação / evidência | Limite restante |
|---|---|---|
| Sem mensageria | Inbox deduplicada, outbox SQLite, retry exponencial, dead-letter após 8 falhas; HTTP real | Sem replay administrativo de dead-letter |
| Sem atualização em tempo real | SSE /events com cursor retomável; mensagens podem circular em ambas as direções | Cliente lento é desconectado; reconecta pelo cursor |
| Token único irrestrito | Credenciais adicionais read/message/memory/negotiate/execute | Token primário continua administrador; sem isolamento por contexto |
| Sem memória compartilhada | /memory com controle otimista de versão | Compartilhada por acesso ao par; sem replicação automática |
| Sem negociação | Propostas persistentes, aceite exclusivo, seleção por capacidade e distribuição entre pares | Uma atribuição pertence ao par receptor; sem consenso global ou replanejamento semântico |
| Sem Git | Worktree, diff, status, commit com arquivos explícitos, merge e retorno de conflitos | Sem fetch/push remoto, sem resolução automática de conflitos |
| Sem revisão cruzada | Dispatch paralelo para revisores distintos, resultados persistentes | Não comprova identidade de modelos; teste echo não valida qualidade de revisão |
| Sem descoberta local | Pesquisa de CLIs e diagnóstico de configuração | Não autentica nem habilita candidatos automaticamente |
| Sem recuperação | Outbox/memória sobrevivem a reinício, tarefas incertas ficam interrupted | Replay de execução com efeitos colaterais exige verificação |

## Riscos de produção não resolvidos

- Plugins JavaScript não confiáveis não são isolados; podem acessar processo e disco ou bloquear o event loop. Usar somente plugins confiáveis e isolamento externo por usuário/contêiner.
- CLI encerra apenas processo imediato no timeout. Descendentes podem sobreviver.
- Um único processo deve ser proprietário de cada banco. Não há lock de processo independente nem lease distribuído.
- Sem quotas globais de disco/conexões, retenção, criptografia de banco ou OAuth.
- MCP permanece no perfil legado; A2A é subconjunto, não conformidade integral.
- Revisão assistida não equivale a scanner de vulnerabilidades certificado nem valida automaticamente correções.

Não classificar esta versão como produção validada. A arquitetura foi ampliada, mas as restrições acima precisam ser tratadas no ambiente de implantação.
