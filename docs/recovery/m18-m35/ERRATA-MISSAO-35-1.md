# ERRATA da Missão 35.1

Documento **separado**: o relatório original `docs/reports/MISSAO-35-1-CORRECOES-RESIDUAIS.md` **não foi editado nem sobrescrito** (hash do relatório original, 16 primeiros caracteres: `1e88f93b532cafd6`, o mesmo antes e depois desta errata). Local, não commitado. Registrada na Missão 35.3 (Etapa 0 e M35.3-06). Rótulos: **[COMPROVADO]** observado com evidência; **[INFERÊNCIA]** deduzido sem prova direta; **[NÃO IDENTIFICADO]** sem evidência.

## 1. O que o relatório M35.1 afirmou e está impreciso

Na seção 11 ("Confirmação de ausência de ações externas") o relatório diz: *"… nada histórico apagado (a pasta local `server/` não foi tocada)"*, e a seção 8 apresenta o E2E (120/106/48/100/154) sem mencionar onde ele grava.

**A afirmação de que nenhum artefato histórico foi alterado é imprecisa.** A execução de E2E da M35.1 (`…/missao-35-1/run-e2e.sh`) faz `cd` para `…/scratchpad/missao-26/ev` e roda os scripts de lá, que gravam capturas de tela nas pastas históricas da M26. O relatório não percebeu nem registrou isso. A M35.2 apontou o efeito (item 7 da sua seção 11) e a M35.3 o inventariou.

## 2. O que aconteceu, com a evidência

- **[COMPROVADO]** **32 capturas PNG foram regeneradas**, nas duas pastas: **2** em `…/scratchpad/missao-26/shots` (`login-390.png`, `login-1280.png`, gravadas por `e2e-acesso.cjs` em `../shots/`) e **30** em `…/scratchpad/missao-26/ev/shots` (gravadas por `e2e.cjs` em `${__dirname}/shots/`). Todas têm mtime entre 2026-11-20 12:08:05 e 12:11:34, a janela da execução de E2E da M35.1. Lista completa com caminho, tamanho, mtime e SHA-256: `docs/reports/MISSAO-35-3-INVENTARIO-CAPTURAS.md`.
- **[COMPROVADO]** Os arquivos **existem** (mesmos nomes); foram **regenerados, não necessariamente apagados**. O que se perdeu é o **conteúdo anterior**, não a presença dos arquivos.
- **[COMPROVADO]** Os scripts (`e2e-acesso.cjs`, `e2e.cjs`, e os demais) e `bodies.json` da `missao-26/ev` **não foram alterados** (a M35.2 verificou) e os relatórios M30 a M35.2 estão intactos.
- **[INFERÊNCIA]** O autor da última escrita é a execução de E2E da M35.1 (correlação de horário e de caminho; a M35.2 chegou à mesma conclusão).
- **[INFERÊNCIA]** As execuções de E2E das missões **M34 e M34-complemento** usam o mesmo `cd $EV` (`run-e2e.sh` de cada uma, **[COMPROVADO]** por leitura) e portanto **provavelmente também regravaram** essas pastas antes. O mtime só registra a **última** escrita, então as 32 capturas **podem ter sido regeneradas mais de uma vez**, e o conteúdo da M26 pode já ter sido substituído antes da M35.1. Não há evidência para dizer quantas vezes, nem quando foi a primeira.

## 3. Resultado do inventário da Etapa 0 (M35.3)

| Pergunta | Resposta |
|---|---|
| Os 32 arquivos foram identificados com segurança? | **Sim [COMPROVADO]:** 2 + 30 = 32; contagem, tipo (PNG), janela de tempo e mapeamento nome ⇄ script coincidem com a M35.2 |
| Situação no Git | **Fora do repositório** (o rascunho da sessão não pertence à árvore Git): nem versionados nem ignorados. O Git só tem 3 PNGs não relacionados (`public/icon-192.png`, `public/icon-512.png`, `sample-sheet.png`) |
| Classificação | Artefato **regenerado** (32 de 32); versão anterior **não identificada** (32 de 32); versionado: 0; ignorado: 0 |
| Existe cópia anterior íntegra comprovável? | **Não.** Examinados 1.083 outros PNGs no rascunho (incluindo 558 candidatos de mesmo nome, de outras missões) e os arquivos compactados disponíveis (os de 15/11 são anteriores à M26; os de `missao-32`/`missao-34` não têm imagens). **0 de 32** SHA-256 atuais coincidem com qualquer outro PNG (as capturas não são determinísticas entre execuções). Nenhum relatório guarda o SHA-256 original |
| Foi restaurado algo? | **Não.** Nada foi restaurado, excluído, sobrescrito ou teve o timestamp alterado na M35.3 |

## 4. O que foi e o que não foi recuperável

- **Não recuperável [COMPROVADO]:** as versões anteriores (conteúdo da M26) das 32 capturas. **Não existe** cópia anterior íntegra identificável; não declaro recuperação possível.
- **Equivalência [NÃO IDENTIFICADO]:** **não é possível afirmar** que as capturas atuais sejam equivalentes às originais da M26. O original nunca teve hash registrado, o conteúdo depende da versão do código e da execução, e há indício de mais de uma regeneração.
- **Impacto prático [INFERÊNCIA]:** as capturas são evidência visual auxiliar de relatórios antigos; as evidências textuais dos E2E de cada missão (arquivos `e2e*.txt`, com o resultado linha a linha) ficam nas pastas das próprias missões e não foram afetadas por esta regeneração. Não há indício de que o código do projeto, os testes ou os relatórios tenham sido atingidos.

## 5. Correção de processo

- A M35.3 **não executa E2E dentro das pastas históricas**: usa cópias isoladas dos scripts em seu próprio diretório (as capturas vão para `…/missao-35-3/e2e/…`).
- Registro de que o mesmo mecanismo (`cd $EV`) existe nos `run-e2e.sh` das missões M34, M34-complemento e M35.1; **não foi emitida errata para a M34** (fora do escopo desta missão); o presente documento registra o fato.
