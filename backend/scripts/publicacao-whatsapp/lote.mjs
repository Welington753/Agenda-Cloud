// Publicação do WhatsApp, etapas 1, 2 e 3 (docs/runbooks/publicacao-whatsapp.md;
// plano em docs/plans/whatsapp-publicacao-etapas-1-2-3.md): versões fixas, as
// migrations 42 e 43 e tudo o que elas mudam de propósito. Conferido contra o
// código por lote.spec.ts. Nenhuma conexão aqui.

/** API e web da publicação: merge do #208 na integração. */
export const CANDIDATA = "f0ddfc7a93290f19b1976237cd125383a0805104";
/** No ar desde 10/12/2026: API em ef4d23c e web em 3746771. Entre os dois só
 * mudam arquivos da API e documentação; o web (src, public e o que o build
 * lê) é o mesmo, então uma worktree de ef4d23c serve às duas versões. */
export const ANTERIOR_API = "ef4d23c9fe4860144dc5b4ef25edf0d97d1ffc3a";
export const ANTERIOR_WEB = "37467710dfb1d6db02e95141890cbe14e1263b0c";

/** O que roda em cada versão. O kit pode estar num commit posterior à
 * candidata, desde que nada disto mude. */
export const CAMINHOS_PUBLICADOS = [
  "src",
  "public",
  "package.json",
  "package-lock.json",
  "next.config.ts",
  "render.yaml",
  "backend/src",
  "backend/package.json",
  "backend/package-lock.json",
  "backend/nest-cli.json",
  "backend/tsconfig.json",
  "backend/tsconfig.build.json",
  "backend/tsconfig.migrations.json",
];
/** Specs da API: o build (exclude de tsconfig.build.json) os deixa de
 * fora, então um spec mudado depois da candidata não muda o que roda. Pathspec
 * do git, somado a CAMINHOS_PUBLICADOS na conferência do código. */
export const FORA_DO_CODIGO_PUBLICADO = [":(glob,exclude)backend/src/**/*spec.ts"];
/** Só a parte do web, para conferir que ef4d23c roda o web de 3746771. */
export const CAMINHOS_DO_WEB = ["src", "public", "next.config.ts", "package-lock.json"];

export const MIGRATIONS_ANTES = 41;
export const PENDENTES = ["WhatsappConsentAuditAction1795824000000", "NotificationManualWhatsapp1795910400000"];
export const MIGRATIONS_DEPOIS = MIGRATIONS_ANTES + PENDENTES.length;
/** A 41ª, que o banco do piloto precisa ter como última antes desta publicação. */
export const ULTIMA_ANTES = "PdvCashRequirement1795737600000";

/**
 * Em que esquema está o banco: 41 (antes), 42 (no meio: a 43 falhou ou não
 * rodou) ou 43 (depois). Histórico fora da ordem, menor ou desconhecido
 * devolve `null`, e o kit recusa. `compiladas`: as 43 da candidata, na ordem.
 */
export function esquemaDoBanco(aplicadas, compiladas) {
  const n = aplicadas.length;
  const naOrdem = JSON.stringify(aplicadas) === JSON.stringify(compiladas.slice(0, n));
  return naOrdem && n >= MIGRATIONS_ANTES && n <= MIGRATIONS_DEPOIS ? n : null;
}

// ------------------------------------------- o que a 42 e a 43 criam, e nada mais

/** 42: um valor novo no enum de auditoria. */
export const ENUM_ALTERADO = "audit_action";
export const VALOR_NOVO_DO_ENUM = "CONSUMER_WHATSAPP_CONSENT";
/** 43: a tabela das tentativas, vazia ao nascer. */
export const TABELA_NOVA = "notification_manual_attempts";
export const COLUNAS_DA_TABELA_NOVA = [
  "id",
  "tenant_id",
  "job_id",
  "user_id",
  "phone_normalized",
  "appointment_start_at",
  "opened_at",
  "expires_at",
  "outcome",
  "outcome_at",
];
/** 43: a coluna nova de `notification_jobs`, nula em toda linha existente. */
export const TABELA_ALTERADA = "notification_jobs";
export const COLUNA_NOVA = "manual_attempt_id";
/** 43: restrições novas (`tabela.nome`). */
export const RESTRICOES_NOVAS = [
  "notification_jobs.ck_notification_jobs_manual",
  "notification_jobs.fk_notification_jobs_manual_attempt",
  "notification_jobs.uq_notification_jobs_tenant_id",
  "notification_manual_attempts.ck_notification_manual_attempts_outcome",
  "notification_manual_attempts.ck_notification_manual_attempts_outcome_at",
  "notification_manual_attempts.ck_notification_manual_attempts_window",
  "notification_manual_attempts.fk_notification_manual_attempts_job",
  "notification_manual_attempts.fk_notification_manual_attempts_user",
  "notification_manual_attempts.pk_notification_manual_attempts",
  "notification_manual_attempts.uq_notification_manual_attempts_tenant_id",
];
/** 43: a única restrição existente que muda (ganha os estados manuais). */
export const RESTRICAO_ALTERADA = "notification_jobs.ck_notification_jobs_status";
export const ESTADOS_MANUAIS = ["MANUAL_CLAIMED", "MANUAL_SENT"];
/** 43: índices novos (os das restrições `pk`/`uq` têm o nome delas). */
export const INDICES_NOVOS = [
  "idx_notification_jobs_manual_center",
  "idx_notification_manual_attempts_job",
  "pk_notification_manual_attempts",
  "uq_notification_jobs_tenant_id",
  "uq_notification_manual_attempts_tenant_id",
];

const faltam = (a, b) => a.filter((x) => !b.includes(x));
const iguais = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/**
 * Compara a estrutura de antes com a de depois das migrations 42 e 43. Cada
 * fotografia tem `tabelas` (linhas, md5 e colunas de cada tabela; no depois,
 * o md5 usa só as colunas de antes), `enums`, `funcoes`, `gatilhos`,
 * `restricoes` e `indices` (nome e md5 da definição) e `colunaNovaPreenchida`
 * (linhas de `notification_jobs` com `manual_attempt_id`, ou null sem a
 * coluna). Devolve a lista de divergências: vazia significa que só mudou o
 * que este arquivo declara e que nenhuma linha existente mudou.
 */
export function divergenciasDaMigracao(antes, depois) {
  const d = [];
  const novas = faltam(Object.keys(depois.tabelas), Object.keys(antes.tabelas));
  if (!iguais(novas, [TABELA_NOVA])) d.push(`tabelas novas: ${novas.join(",") || "nenhuma"}`);
  const nova = depois.tabelas[TABELA_NOVA];
  if (nova && (nova.linhas !== 0 || JSON.stringify(nova.colunas) !== JSON.stringify(COLUNAS_DA_TABELA_NOVA))) d.push(`${TABELA_NOVA}: ${nova.linhas} linha(s), colunas ${nova.colunas.join(",")}`);
  for (const [t, a] of Object.entries(antes.tabelas)) {
    const b = depois.tabelas[t];
    if (!b) {
      d.push(`${t}: tabela sumiu`);
      continue;
    }
    if (t === "typeorm_migrations") {
      if (b.linhas !== a.linhas + PENDENTES.length) d.push(`typeorm_migrations: ${a.linhas} para ${b.linhas}`);
      continue;
    }
    if (a.linhas !== b.linhas) d.push(`${t}: ${a.linhas} linha(s) antes, ${b.linhas} depois`);
    else if (a.md5 !== b.md5) d.push(`${t}: conteúdo mudou`);
    const esperadas = t === TABELA_ALTERADA ? [...a.colunas, COLUNA_NOVA] : a.colunas;
    if (JSON.stringify(esperadas) !== JSON.stringify(b.colunas)) d.push(`${t}: colunas mudaram`);
  }
  if (depois.colunaNovaPreenchida !== 0) d.push(`${TABELA_ALTERADA}.${COLUNA_NOVA}: ${depois.colunaNovaPreenchida} linha(s) preenchida(s)`);
  const enumEsperado = { ...antes.enums, [ENUM_ALTERADO]: [...(antes.enums[ENUM_ALTERADO] ?? []), VALOR_NOVO_DO_ENUM].sort() };
  const ordenar = (e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, [...v].sort()]).sort(([a], [b]) => a.localeCompare(b)));
  if ((antes.enums[ENUM_ALTERADO] ?? []).includes(VALOR_NOVO_DO_ENUM)) d.push(`${ENUM_ALTERADO} já tinha ${VALOR_NOVO_DO_ENUM}`);
  else if (JSON.stringify(ordenar(enumEsperado)) !== JSON.stringify(ordenar(depois.enums))) d.push("enums: mudou mais que o valor novo de audit_action");
  if (!iguais(antes.funcoes, depois.funcoes)) d.push("funções mudaram");
  if (!iguais(antes.gatilhos, depois.gatilhos)) d.push("gatilhos mudaram");
  const restricoes = faltam(Object.keys(depois.restricoes), Object.keys(antes.restricoes));
  if (!iguais(restricoes, RESTRICOES_NOVAS)) d.push(`restrições novas: ${restricoes.join(",") || "nenhuma"}`);
  for (const [r, def] of Object.entries(antes.restricoes)) {
    if (!(r in depois.restricoes)) d.push(`restrição sumiu: ${r}`);
    else if (r === RESTRICAO_ALTERADA) {
      if (def === depois.restricoes[r]) d.push(`${r}: não ganhou os estados manuais`);
    } else if (def !== depois.restricoes[r]) d.push(`restrição mudou: ${r}`);
  }
  if (!(RESTRICAO_ALTERADA in antes.restricoes)) d.push(`${RESTRICAO_ALTERADA} não existia antes`);
  const indices = faltam(Object.keys(depois.indices), Object.keys(antes.indices));
  if (!iguais(indices, INDICES_NOVOS)) d.push(`índices novos: ${indices.join(",") || "nenhum"}`);
  for (const [i, def] of Object.entries(antes.indices)) {
    if (!(i in depois.indices)) d.push(`índice sumiu: ${i}`);
    else if (def !== depois.indices[i]) d.push(`índice mudou: ${i}`);
  }
  return d;
}

/**
 * Retorno de código com o banco na 42 ou na 43 (nunca `down`). Permitido com
 * o ensaio aprovado. `manual` traz as contagens lidas na hora: elas não
 * impedem (o ensaio prova o retorno com reservas abertas, abandonadas e
 * concluídas), mas viram avisos para quem decide.
 */
export function avaliarRetorno(manual, ensaioAprovado) {
  const impedem = [];
  const avisos = [];
  if (!manual) impedem.push("estado da central não lido");
  if (!ensaioAprovado) impedem.push("ensaio sem aprovação");
  if (manual?.reservadas > 0) {
    avisos.push(
      `${manual.reservadas} mensagem(ns) reservada(s) (MANUAL_CLAIMED): a API anterior não as cancela ao cancelar ou remarcar; nada é enviado, e a candidata confere tudo de novo se voltar`,
    );
  }
  if (manual?.abertasAgora > 0) avisos.push(`${manual.abertasAgora} abertura(s) dentro dos 5 minutos: a central some da tela com o web anterior`);
  if (manual?.tentativas > 0 || manual?.tarefasManuais > 0) avisos.push("o down da 43 recusaria (há tentativa registrada); o retorno é só de código");
  return { permitido: impedem.length === 0, impedem, avisos };
}

/**
 * A tabela nova fica coberta pelo backup automático? `papel` é o estado lido
 * no banco: se `agenda_backup` existe, se o papel que aplica as migrations tem
 * o privilégio padrão de SELECT para ele no esquema public e, depois da 43,
 * se ele já lê a tabela nova. Devolve o código do problema, ou null.
 */
export function problemaDoBackupAutomatico(papel, migrado) {
  if (!papel) return "ERR_PAPEL_DE_BACKUP_NAO_LIDO";
  if (!papel.existe) return null;
  if (!migrado && !papel.padraoDoMigrador) return "ERR_BACKUP_AUTOMATICO_NAO_COBRIRIA_A_TABELA_NOVA";
  if (migrado && !papel.leTabelaNova) return "ERR_BACKUP_AUTOMATICO_NAO_LE_A_TABELA_NOVA";
  return null;
}

/**
 * Estado do backup automático visto pelo banco, para o log e o
 * `operacoes.jsonl` (lote B1). Antes, o registro dizia "ok" também com o
 * papel ausente, porque só queria dizer "nada impede o migrar".
 * - `nao_verificado`: o papel não foi lido;
 * - `nao_configurado`: `agenda_backup` não existe neste banco;
 * - `com_erro:<codigo>`: o papel existe, mas não cobre (ou não cobriria) a
 *   tabela nova;
 * - `configurado`: o papel existe e cobre a tabela nova. Fala SÓ do papel no
 *   banco: se o job roda e conclui é o monitor (Healthchecks) que diz.
 * Quem bloqueia o `migrar` continua sendo `problemaDoBackupAutomatico`.
 */
export function estadoDoBackupAutomatico(papel, migrado) {
  if (!papel) return "nao_verificado";
  if (!papel.existe) return "nao_configurado";
  const problema = problemaDoBackupAutomatico(papel, migrado);
  return problema ? `com_erro:${problema}` : "configurado";
}
