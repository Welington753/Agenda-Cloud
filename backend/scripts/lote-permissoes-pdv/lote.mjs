// O lote "permissões individuais + PDV" (docs/runbooks/publicacao-permissoes-pdv.md):
// versões fixas, as 12 migrations e tudo o que elas mudam de propósito.
// Conferido contra o código por lote.spec.ts. Nenhuma conexão aqui.

export const CANDIDATA = "96d2ef3d12e81d782092b3739587d7fa6d7374f6";
export const ANTERIOR = "8f71335a59b062462b658cce810160b18fc82b80";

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

export const MIGRATIONS_ANTES = 28;
/** 29 a 40, na ordem. Aplicadas uma a uma, cada uma na própria transação. */
export const PENDENTES = [
  "PermissionModelEnumValues1794700800000",
  "PermissionAccessModel1794787200000",
  "ApprovalColumns1794873600000",
  "CashEnumValues1794960000000",
  "CashSessions1795046400000",
  "ConsumerOptionalContact1795132800000",
  "TypedSaleEnumValues1795219200000",
  "TypedSale1795305600000",
  "SaleDraftEnumValues1795392000000",
  "SaleDrafts1795478400000",
  "ProductPdvAvailability1795564800000",
  "SaleDraftRequests1795651200000",
];
export const MIGRATIONS_DEPOIS = MIGRATIONS_ANTES + PENDENTES.length;

/**
 * Em que esquema está o banco do backup: 28 (antes do lote) ou 40 (o atual).
 * Histórico no meio do caminho, fora da ordem ou desconhecido devolve `null`,
 * e o kit recusa. `compiladas`: as 40 da candidata, na ordem.
 */
export function esquemaDoBackup(aplicadas, compiladas) {
  const n = aplicadas.length;
  const naOrdem = JSON.stringify(aplicadas) === JSON.stringify(compiladas.slice(0, n));
  return naOrdem && (n === MIGRATIONS_ANTES || n === MIGRATIONS_DEPOIS) ? n : null;
}

/** Colunas acrescentadas a tabelas que já existiam, com o valor que toda linha
 * existente precisa ter depois das migrations. */
export const COLUNAS_NOVAS = {
  appointment_payments: { cash_session_id: null, refund_approved_by_user_id: null, refund_cash_session_id: null },
  consumers: { tax_document: null },
  memberships: { access_model: "LEGADO", job_title: null },
  sale_items: { kind: "PRODUTOS" },
  sale_payments: { cash_session_id: null, refund_approved_by_user_id: null, refund_cash_session_id: null, tendered_cents: null },
  sales: { cancel_approved_by_user_id: null, cash_session_id: null, kind: "PRODUTOS", price_approved_by_user_id: null },
  stock_products: { pdv_available: "true" },
  tenants: { cash_control_enabled_at: null, cash_control_enabled_by_user_id: null, cash_control_request_key: null },
};

/** Tabelas novas: existem vazias depois das migrations. */
export const TABELAS_NOVAS = [
  "cash_movements",
  "cash_session_counters",
  "cash_session_totals",
  "cash_sessions",
  "sale_draft_counters",
  "sale_draft_lines",
  "sale_draft_requests",
  "sale_drafts",
];

/** Valores acrescentados aos enums. */
export const ENUMS_NOVOS = {
  audit_action: [
    "CASH_CONTROL_DISABLED",
    "CASH_CONTROL_ENABLED",
    "CASH_MOVEMENT_RECORDED",
    "CASH_SESSION_CLOSED",
    "CASH_SESSION_OPENED",
    "SALE_DRAFT_DISCARDED",
  ],
  permission: [
    "ATENDIMENTO_PROPRIO_VER",
    "CAIXA_ABRIR",
    "CAIXA_ENTRADA",
    "CAIXA_FECHAR",
    "CAIXA_SANGRIA",
    "CAIXA_SANGRIA_AUTORIZAR",
    "ESTOQUE_CONFERIR",
    "ESTOQUE_ESTORNAR",
    "ESTOQUE_MOVIMENTAR",
    "ESTOQUE_PRODUTOS",
    "RECEBIMENTOS_ESTORNAR_AUTORIZAR",
    "VENDAS_ALTERAR_PRECO_AUTORIZAR",
    "VENDAS_CANCELAR_AUTORIZAR",
    "VENDAS_DIGITAR",
    "VENDAS_ESPERA_OUTRAS",
    "VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR",
    "VENDAS_RECEBER_OUTRAS",
  ],
  permission_mode: ["APPROVAL"],
};

const lista = (o) => Object.entries(o).flatMap(([k, v]) => v.map((x) => `${k}.${x}`));
const faltam = (a, b) => a.filter((x) => !b.includes(x));

/**
 * Compara o estado de antes com o de depois das 12 migrations. `antes` e
 * `depois` vêm de `fotografarEstrutura` (operar.mjs), os dois com os md5
 * calculados SÓ sobre as colunas de antes. Devolve a lista de divergências:
 * vazia significa que só mudou o que este arquivo declara.
 */
export function divergenciasDaMigracao(antes, depois) {
  const d = [];
  const novas = faltam(Object.keys(depois.tabelas), Object.keys(antes.tabelas)).sort();
  if (JSON.stringify(novas) !== JSON.stringify(TABELAS_NOVAS)) d.push(`tabelas novas: ${novas.join(",") || "nenhuma"}`);
  for (const t of novas) if (depois.tabelas[t].linhas !== 0) d.push(`${t}: tabela nova com ${depois.tabelas[t].linhas} linha(s)`);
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
    else if (a.md5 !== b.md5) d.push(`${t}: conteúdo das colunas antigas mudou`);
    const colunas = faltam(b.colunas, a.colunas).sort();
    const esperadas = Object.keys(COLUNAS_NOVAS[t] ?? {}).sort();
    if (JSON.stringify(colunas) !== JSON.stringify(esperadas)) d.push(`${t}: colunas novas ${colunas.join(",") || "nenhuma"}`);
    if (faltam(a.colunas, b.colunas).length) d.push(`${t}: perdeu ${faltam(a.colunas, b.colunas).join(",")}`);
    if (b.foraDoPadrao) d.push(`${t}: ${b.foraDoPadrao} linha(s) com coluna nova fora do valor inicial`);
  }
  const enums = faltam(lista(depois.enums), lista(antes.enums)).sort();
  const enumsEsperados = lista(ENUMS_NOVOS).sort();
  if (JSON.stringify(enums) !== JSON.stringify(enumsEsperados)) {
    d.push(`enums: a mais ${faltam(enums, enumsEsperados).join(",") || "-"}; faltando ${faltam(enumsEsperados, enums).join(",") || "-"}`);
  }
  if (faltam(lista(antes.enums), lista(depois.enums)).length) d.push("enums: valor antigo sumiu");
  return d;
}

/** Retorno ao par anterior: todas as condições em zero E o ensaio aprovado. */
export function avaliarRetorno(contagens, ensaioAprovado) {
  const impedem = contagens.filter((c) => Number(c.total) !== 0).map((c) => `${c.condicao}=${c.total}`);
  if (contagens.length === 0) impedem.push("nenhuma condição lida");
  if (!ensaioAprovado) impedem.push("ensaio do par anterior sem aprovação");
  return { permitido: impedem.length === 0, impedem };
}

/**
 * ACESSOS. Áreas que o piloto não tinha na sessão e a regra do piloto que cada
 * uma repete (as mesmas de test/access-fingerprint, AREAS_NOVAS). Ninguém
 * ganha acesso: a área nova só aparece para quem já podia a operação.
 */
export const AREAS_NOVAS = {
  VISAO_GERAL: (areas, v) => v.role === "DONO" && (v.respostas["painel.resumo"]?.ok === true || areas.has("AGENDA_VER")),
  ESTOQUE_PRODUTOS: (areas) => areas.has("ESTOQUE_GERENCIAR"),
  ESTOQUE_MOVIMENTAR: (areas) => areas.has("ESTOQUE_GERENCIAR"),
  ESTOQUE_ESTORNAR: (areas) => areas.has("ESTOQUE_GERENCIAR"),
  ESTOQUE_CONFERIR: (areas) => areas.has("ESTOQUE_GERENCIAR"),
  VENDAS_DIGITAR: (areas, v) => v.role === "DONO" && areas.has("VENDAS_NOVA"),
  VENDAS_RECEBER_OUTRAS: (areas) => areas.has("VENDAS_RECEBER") && areas.has("VENDAS_VER_TODAS"),
};

/** Campos que a candidata acrescentou às respostas, por rota do coletor:
 * CPF/CNPJ do cliente, "Disponível no PDV" e o tipo da venda. */
export const CAMPOS_NOVOS = {
  "clientes.pagina": ["consumers[].taxDocument"],
  "estoque.produtos": ["products[].pdvAvailable"],
  "vendas.lista.all": ["sales[].kind"],
  "vendas.lista.mine": ["sales[].kind"],
};

/**
 * Compara a coleta do piloto com a da candidata, vínculo a vínculo.
 * `afetadosServicos`: vínculos do levantamento da correção de Serviços, os
 * únicos que podem perder uma consulta. Devolve o que mudou de propósito e o
 * que não tem explicação (qualquer item reprova).
 */
export function compararAcessos(antes, depois, afetadosServicos) {
  const intencionais = new Map();
  const inexplicadas = [];
  const anotar = (texto) => intencionais.set(texto, (intencionais.get(texto) ?? 0) + 1);
  if (JSON.stringify(antes.opcoes) !== JSON.stringify(depois.opcoes)) inexplicadas.push("opções da coleta diferentes");
  for (const c of [antes, depois]) if (c.tabelasAlteradas.length) inexplicadas.push("a coleta alterou tabelas");
  const d = new Map(depois.vinculos.map((v) => [v.membershipId, v]));
  if (d.size !== antes.vinculos.length) inexplicadas.push(`vínculos: ${antes.vinculos.length} antes, ${d.size} depois`);
  const perderam = [];
  for (const a of antes.vinculos) {
    const b = d.get(a.membershipId);
    if (!b) {
      inexplicadas.push(`${a.role} ${a.membershipId}: ausente depois`);
      continue;
    }
    for (const rota of new Set([...Object.keys(a.respostas), ...Object.keys(b.respostas)])) {
      const onde = `${a.role} ${a.membershipId} ${rota}`;
      const ra = a.respostas[rota];
      const rb = b.respostas[rota];
      if (rota === "equipe.individual") {
        // Só existe na versão nova: o que a conversão proporia. Nada gravado.
        if (ra?.resumo?.some?.((x) => x[1] !== null)) inexplicadas.push(`${onde}: o piloto já tinha modelo individual`);
        if (rb?.resumo?.some?.((x) => x[1] !== "LEGADO" || x[2] !== null)) inexplicadas.push(`${onde}: acesso fora do modelo anterior`);
        continue;
      }
      if (!ra || !rb) inexplicadas.push(`${onde}: rota ausente`);
      else if (rota === "sessao.areas") {
        const areas = new Set(ra.resumo);
        const esperadas = [...areas, ...Object.keys(AREAS_NOVAS).filter((k) => AREAS_NOVAS[k](areas, a))].sort();
        if (JSON.stringify(esperadas) !== JSON.stringify([...rb.resumo].sort())) {
          inexplicadas.push(`${onde}: a mais ${faltam(rb.resumo, esperadas).join(",") || "-"}; a menos ${faltam(esperadas, rb.resumo).join(",") || "-"}`);
        } else for (const k of faltam(esperadas, [...areas])) anotar(`sessão: área ${k}, para quem já podia (${a.role})`);
      } else if (ra.ok && !rb.ok && rota === "servicos.lista" && rb.status === 403 && afetadosServicos.includes(a.membershipId)) {
        perderam.push(a.membershipId);
        anotar("serviços: gerente sem confirmação do dono deixa de consultar pela API");
      } else if (ra.ok !== rb.ok) inexplicadas.push(`${onde}: ${ra.ok ? "resposta" : ra.status} virou ${rb.ok ? "resposta" : rb.status}`);
      else if (!ra.ok) {
        if (ra.status !== rb.status || ra.code !== rb.code) inexplicadas.push(`${onde}: recusa ${ra.status}/${ra.code} virou ${rb.status}/${rb.code}`);
      } else if (JSON.stringify(ra.resumo) !== JSON.stringify(rb.resumo)) inexplicadas.push(`${onde}: resumo diferente`);
      else if (ra.sha256 !== rb.sha256) {
        const grupo = rota.replace(/\.\d+$/, "");
        const mudaram = Object.keys(ra.campos).filter((k) => ra.campos[k] !== rb.campos[k]);
        const novos = faltam(Object.keys(rb.campos), Object.keys(ra.campos));
        const permitidos = CAMPOS_NOVOS[grupo] ?? [];
        if (mudaram.length) inexplicadas.push(`${onde}: mudou ${mudaram.slice(0, 8).join(",")}`);
        if (faltam(novos, permitidos).length) inexplicadas.push(`${onde}: campo novo ${faltam(novos, permitidos).slice(0, 8).join(",")}`);
        if (!mudaram.length && !faltam(novos, permitidos).length) anotar(`${grupo}: só campos novos (${novos.join(",")})`);
      }
    }
  }
  // O levantamento e a comparação precisam apontar as mesmas pessoas ativas.
  const ativos = antes.vinculos.filter((v) => v.status === "ACTIVE" && afetadosServicos.includes(v.membershipId)).map((v) => v.membershipId);
  for (const m of ativos) if (!perderam.includes(m) && antes.vinculos.find((v) => v.membershipId === m).respostas["servicos.lista"]?.ok) inexplicadas.push(`${m}: no levantamento de Serviços, mas sem mudança`);
  return { intencionais: Object.fromEntries(intencionais), inexplicadas };
}
