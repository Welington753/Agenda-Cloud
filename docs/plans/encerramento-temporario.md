# Encerramento temporário do TimVix

O responsável vai pausar o TimVix por alguns meses. Antes disso, o objetivo
é deixar o sistema:

- estável e protegido;
- documentado;
- com backup automático;
- a custo **R$ 0**.

Este documento ordena as etapas e diz onde está cada uma. Não traz
endereço, credencial nem dado de estabelecimento.

**Regras desta fase** (do responsável, 16/12/2026):

- nenhuma funcionalidade nova e nenhuma mudança estrutural desnecessária;
- nada pago: sem cartão, sem plano contratado, sem cobrança;
- nunca `npm audit fix --force`;
- publicação, merge de cada lote, acesso ao piloto e contas externas só com
  autorização explícita, etapa por etapa.

## Estado e retomada

**Checkpoint de 16/12/2026.**

- **Piloto:** API e web em `8517c3c`, banco com 43 migrations, Auto-Deploy
  desligado. O retorno é `f0ddfc7`, só com autorização. Registro em
  `publicacao-seguranca-dependencias.md`.
- **Integração:** `44d52fa` (este plano, PR #224, mesclado em 16/12/2026
  com autorização do responsável). Nada foi publicado depois de `8517c3c`.
- **Etapa 1 (feita, 16/12/2026):** os merges autorizados, com a branch
  mantida em cada um.
  - **#214** (registro da publicação do WhatsApp): antes do merge recebeu a
    integração e uma atualização. O item 3 passou a "resolvido pelo #219",
    e o item 2 foi remetido ao B1. Merge `203ded0`, com o tree igual ao do
    head.
  - **#221** (registro da publicação de segurança): merge `a78195e`, com o
    tree igual ao esperado.
  - **#222** (remoção do Prisma legado): conferido antes do merge:
    - nenhum uso de Prisma, `tsx` ou `@next/env` direto (este só vem pelo
      `next`);
    - `render.yaml` sem Prisma;
    - `npm ci`, lint, tipos, 1.556 testes unitários e build verdes;
    - merge sobre a integração nova diferente do head aprovado no CI só nos
      dois arquivos de docs.

    Merge `87b583b`.
- **Etapa 2, B1 (backup automático): PR #223.**
  - Implementado e testado só com dados fictícios. O estado detalhado está
    em `backup-e-monitoramento.md`, seção 7.0.
  - Recebeu os ajustes da revisão do responsável (16/12/2026):
    - toda falha da conferência mensal avisa o monitor uma vez;
    - a conferência só restaura no PostgreSQL descartável que ela cria;
    - a estimativa de download do B2 foi corrigida, com o arquivo de folga
      para o primeiro ciclo.
  - Merge autorizado pelo responsável com a revisão sem defeito pendente e
    o CI final verde.
  - Nada configurado: sem conta, sem credencial, sem papel no Neon, sem
    ativação.
- **Pendente com o responsável, nesta ordem:**
  1. As checagens com login do piloto atual: os checklists do #214 e do
     #221 (`publicacao-seguranca-dependencias.md`, seção 4, itens 5 a 8).
  2. Com autorização, configurar e ativar o B1 pelo roteiro
     `docs/runbooks/backup-piloto-automatico.md`, seções 3 e 4. Isso
     inclui o arquivo de folga do B2 (seção 3.2), antes da primeira
     execução.
  3. Decidir D3 e D4, e a janela da publicação consolidada.
- **Só neste computador:**
  - os backups manuais antigos e os registros em `~/AgendaCloud-operacoes`,
    inclusive as evidências do ensaio do B1;
  - as ferramentas em `~/AgendaCloud-ferramentas`.

  Nada disso é necessário para retomar.

## Etapas posteriores (só plano; nenhuma iniciada)

Cada etapa é um PR próprio para a integração, com o CI completo verde no
head final. Nada é publicado sem a etapa 3.

### 1. D3: vulnerabilidade de produção da API

- **O que é:** o `multer` 2.2.0, fixado por `@nestjs/platform-express`
  12.0.1, responde pelos 2 alertas altos de `npm audit --omit=dev` da API.
  A correção exige `@nestjs/platform-express` 12.3.0 ou mais nova.
- **Alcance:** não é alcançável hoje (não há upload nem `FileInterceptor`),
  mas fica no runtime publicado.
- **Caminho:**
  1. Com `npm view @nestjs/platform-express versions` e
     `npm view @nestjs/core versions`, achar a menor versão da família
     `@nestjs/*` que traga o `multer` corrigido.
  2. Subir a família junta (`common`, `core`, `platform-express`, `testing`
     e afins) para essa versão, sem pular versão maior.
  3. Conferir as notas de versão de cada pacote.
- **Prova:**
  - `npm audit --omit=dev` da API sem alerta alto;
  - `npm run test`, `test:e2e`, `typecheck` e `npx tsc --noEmit -p
    tsconfig.build.json`;
  - no CI, `test:db-e2e` e as suítes de navegador.
- **Fora de escopo:** qualquer outra atualização.

### 2. D4: alertas críticos e altos só de desenvolvimento

**Números de 16/12/2026:**

- API: 12 alertas no total, com os 2 do D3.
- Web, depois da remoção do Prisma: 14 no total e 0 de produção.

Nenhum entra no runtime publicado.

**Regras:**

- Só atualização compatível: patch, minor ou `overrides` pontuais, cada um
  testado.
- Um PR para a API e outro para o web, se os dois tiverem o que corrigir.
- Versão maior (por exemplo, `vite` ou `vitest`) vai para uma lista adiada,
  com o motivo. Não entra nesta fase.
- O que não tiver correção compatível fica registrado como aceito, com o
  motivo (ferramenta de desenvolvimento, fora do runtime).

### 3. Publicação consolidada

Um SHA só para API e web, depois dos merges que o responsável aprovar
(D3, e o que mais estiver na integração).

- **Roteiro:** `docs/runbooks/publicacao-piloto-render.md`.
- **Antes:**
  - backup manual somente leitura, com restauração conferida em banco
    descartável;
  - conferir no painel do Render que o comando de build do web não chama o
    Prisma. O `render.yaml` não chama, mas o painel pode sobrescrever.
- **Ordem:** API, depois web, os dois no mesmo SHA. Sem migration nova (o
  banco segue em 43), a não ser que algum lote aprovado traga uma.
- **Retorno:** web, depois API, para `8517c3c`, só com autorização.
- **O B1 não depende desta publicação:** o job do backup faz checkout de um
  SHA fixo e revisado do repositório público, sem deploy.

### 4. Validação funcional geral (com login, pelo responsável)

Checklist, em computador e no celular:

- **Dono:**
  - Início e Agenda (criar, remarcar, concluir, cancelar);
  - Profissionais, Serviços e Clientes;
  - Equipe e acessos;
  - Comissões e Configurações.
- **Gerente e profissional:** o menu e as recusas de cada papel.
- **Portal da plataforma:**
  - 2FA;
  - Contas e acessos;
  - Planos e adicionais.
- **Agendamento público** `/agendar/<slug>` num estabelecimento real.
- **PDV e caixa:** abrir e fechar o caixa (obrigatório no piloto), venda no
  Balcão, venda digitada, venda em espera e A receber.
- **WhatsApp manual:** o contato semiautomático.
- **Recuperação de senha:** o e-mail real chega.
- **Celular:** iPhone e Android, com o tema claro e o escuro.

Cada item recebe "ok" ou o problema, com data, na seção 4 do roteiro da
publicação.

### 5. Documento final de estado e retomada

Um `docs/plans/estado-final-encerramento.md` curto, escrito por último.
Deve trazer:

- **Versões:** SHA no ar (API e web), migrations aplicadas e retorno.
- **Serviços e contas:** Render, Neon, GitHub (repositório de operação),
  Backblaze e Healthchecks. Para cada um, o plano gratuito e o que geraria
  cobrança, sem credenciais.
- **Backups e chaves:** onde estão, sem os valores (B2, gerenciador de
  senhas, cópia offline).
- **Rotina mensal:**
  - conferência de restauração (roteiro do backup, seção 6);
  - painéis do Neon e do Render;
  - os três checks.
- **Pendências e decisões em aberto,** com os documentos onde estão.
- **Como retomar:**
  - num computador novo (roteiro do backup, seção 11);
  - a ordem para voltar a desenvolver (este plano, `plano-de-expansao.md` e
    o mapa técnico).

## Riscos desta fase

- **Sem backup automático até o B1 ser ativado.** O único ponto de
  recuperação fora do Neon é o backup manual da última publicação, mais o
  histórico de 6 h do Neon Free.
- **Custo da Backblaze:** não está documentado o que acontece numa conta
  sem forma de pagamento acima da faixa grátis (roteiro do backup,
  seção 3.2). Conferir no cadastro, antes de enviar qualquer arquivo.
- **Consumo do Neon:** a transferência do backup é estimada. A medida real é
  o painel, lido na rotina mensal. Uma suspensão por cota derruba o
  sistema, não gera cobrança.
- **Checagens com login** ainda não feitas na versão no ar.
