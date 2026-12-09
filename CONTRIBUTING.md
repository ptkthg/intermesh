# Contribuindo

Requisitos: Node.js 24+. Sem dependências: `npm test` roda a suíte, `npm run check` valida a sintaxe de todos os `.mjs`.

1. Abra uma issue descrevendo o problema ou a proposta. Vulnerabilidades: veja `SECURITY.md` (relato privado).
2. Todo comportamento novo vem com teste. Correções de segurança vêm com um teste que **falha antes** e passa depois.
3. Rode `npm test`, `npm run check` e `node scripts/fuzz.mjs 500 1` antes do pull request.
4. Nunca inclua segredos, tokens, caminhos pessoais ou saídas de provedores com dados reais. Fim de linha é LF (`.gitattributes`).
5. Contribuições são licenciadas sob Apache-2.0.
