// Publicação do caixa obrigatório no PDV com a chave DESLIGADA
// (docs/runbooks/publicacao-caixa-obrigatorio.md): versões fixas, a
// migration 41 e tudo o que ela muda de propósito. Conferido contra o código
// por lote.spec.ts. Nenhuma conexão aqui.

/** API e web da publicação: merge do #191 na integração. */
export const CANDIDATA = "37467710dfb1d6db02e95141890cbe14e1263b0c";
/** O par no ar desde 09/12/2026: API em 776aece e web em 268056b. Entre os
 * dois só mudam o web e os kits; o código da API (backend/src e o que o build
 * lê) é o mesmo, então uma worktree de 268056b serve às duas versões. */
export const ANTERIOR_API = "776aecefc0807a139ada2b8cbfa4ec057b7ffe81";
export const ANTERIOR_WEB = "268056bbd176004e0f8da4343011a933b40d48d5";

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
/** Só a parte da API, para conferir que 268056b roda a API de 776aece. */
export const CAMINHOS_DA_API = CAMINHOS_PUBLICADOS.filter((c) => c.startsWith("backend/"));

export const MIGRATIONS_ANTES = 40;
export const PENDENTE = "PdvCashRequirement1795737600000";
export const MIGRATIONS_DEPOIS = MIGRATIONS_ANTES + 1;

/**
 * Em que esquema está o banco: 40 (antes) ou 41 (depois). Histórico fora da
 * ordem, no meio do caminho ou desconhecido devolve `null`, e o kit recusa.
 * `compiladas`: as 41 da candidata, na ordem.
 */
export function esquemaDoBanco(aplicadas, compiladas) {
  const n = aplicadas.length;
  const naOrdem = JSON.stringify(aplicadas) === JSON.stringify(compiladas.slice(0, n));
  return naOrdem && (n === MIGRATIONS_ANTES || n === MIGRATIONS_DEPOIS) ? n : null;
}

/** O que a migration 41 cria. Nenhuma tabela existente ganha ou perde coluna,
 * nenhum enum muda e nenhuma linha existente é tocada. */
export const TABELA_NOVA = "pdv_cash_requirement";
export const FUNCOES_NOVAS = ["pdv_cash_required", "pdv_cash_requirement_guard", "sale_payments_pdv_cash_guard", "tenants_pdv_cash_guard"];
export const GATILHOS_NOVOS = [
  "pdv_cash_requirement.trg_pdv_cash_requirement_guard",
  "sale_payments.trg_sale_payments_pdv_cash_guard",
  "tenants.trg_tenants_pdv_cash_guard",
];

const faltam = (a, b) => a.filter((x) => !b.includes(x));
const iguais = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/**
 * Compara a estrutura de antes com a de depois da migration 41. Cada
 * fotografia tem `tabelas` (linhas, md5 e colunas de cada tabela), `enums`,
 * `funcoes`, `gatilhos` e `chave` (a linha de `pdv_cash_requirement`, ou
 * null). Devolve a lista de divergências: vazia significa que só mudou o que
 * este arquivo declara e que a chave nasceu desligada.
 */
export function divergenciasDaMigracao(antes, depois) {
  const d = [];
  const novas = faltam(Object.keys(depois.tabelas), Object.keys(antes.tabelas));
  if (!iguais(novas, [TABELA_NOVA])) d.push(`tabelas novas: ${novas.join(",") || "nenhuma"}`);
  for (const [t, a] of Object.entries(antes.tabelas)) {
    const b = depois.tabelas[t];
    if (!b) {
      d.push(`${t}: tabela sumiu`);
      continue;
    }
    if (t === "typeorm_migrations") {
      if (b.linhas !== a.linhas + 1) d.push(`typeorm_migrations: ${a.linhas} para ${b.linhas}`);
      continue;
    }
    if (a.linhas !== b.linhas) d.push(`${t}: ${a.linhas} linha(s) antes, ${b.linhas} depois`);
    else if (a.md5 !== b.md5) d.push(`${t}: conteúdo mudou`);
    if (JSON.stringify(a.colunas) !== JSON.stringify(b.colunas)) d.push(`${t}: colunas mudaram`);
  }
  if (JSON.stringify(antes.enums) !== JSON.stringify(depois.enums)) d.push("enums mudaram");
  const funcoes = faltam(depois.funcoes, antes.funcoes);
  if (!iguais(funcoes, FUNCOES_NOVAS)) d.push(`funções novas: ${funcoes.join(",") || "nenhuma"}`);
  if (faltam(antes.funcoes, depois.funcoes).length) d.push(`funções sumiram: ${faltam(antes.funcoes, depois.funcoes).join(",")}`);
  const gatilhos = faltam(depois.gatilhos, antes.gatilhos);
  if (!iguais(gatilhos, GATILHOS_NOVOS)) d.push(`gatilhos novos: ${gatilhos.join(",") || "nenhum"}`);
  if (faltam(antes.gatilhos, depois.gatilhos).length) d.push(`gatilhos sumiram: ${faltam(antes.gatilhos, depois.gatilhos).join(",")}`);
  if (antes.chave !== null) d.push("a chave já existia antes da migration");
  if (depois.chave?.ligada !== false || depois.chave?.linhas !== 1) d.push(`chave depois da migration: ${JSON.stringify(depois.chave)}`);
  return d;
}

/**
 * Retorno ao par anterior com o banco na 41 (nunca `down`). Permitido só com
 * a chave lida DESLIGADA na hora e o ensaio aprovado. Chave ligada: primeiro
 * desligar pelo roteiro da chave, com autorização própria.
 */
export function avaliarRetorno(chave, ensaioAprovado) {
  const impedem = [];
  if (!chave) impedem.push("chave não lida");
  else if (chave.linhas !== 1) impedem.push(`chave com ${chave.linhas} linha(s)`);
  else if (chave.ligada !== false) impedem.push("chave LIGADA");
  if (!ensaioAprovado) impedem.push("ensaio sem aprovação");
  return { permitido: impedem.length === 0, impedem };
}
