// Estabelecimento fictício e uso diário do ensaio: a mesma rotina roda com a
// versão anterior e com a candidata. Só PostgreSQL descartável local; contas
// @example.test; nenhuma linha que já existia na cópia é alterada.
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parar } from "../operacao-piloto.mjs";
import { RAIZ, log } from "./comum.mjs";

export const WEB = "http://127.0.0.1:3600";
export const API = "http://127.0.0.1:3601";
const hex = (n) => randomBytes(n).toString("hex");
const id = () => `e${hex(11)}`;
const chave = () => hex(16);
const DIA = 86_400_000;
const diaLocal = (instante) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(instante));

/** Cliente HTTP com o cookie de uma sessão. */
export function sessao(token) {
  const cookie = `session_token=${token}`;
  const http = async (metodo, caminho, corpo) => {
    const r = await fetch(`${API}${caminho}`, {
      method: metodo,
      headers: { "content-type": "application/json", origin: WEB, cookie },
      ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
    });
    const texto = await r.text();
    let json = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      json = texto;
    }
    return { status: r.status, corpo: json };
  };
  /** Exige o sucesso e devolve o corpo. */
  http.ok = async (metodo, caminho, corpo) => {
    const r = await http(metodo, caminho, corpo);
    if (r.status >= 300) parar(`ERR_ROTINA ${metodo} ${caminho.replace(/e[0-9a-f]{22}/g, ":id")} ${r.status} ${JSON.stringify(r.corpo).slice(0, 250)}`);
    return r.corpo;
  };
  return http;
}

/** Sessão gravada direto no banco: não gasta o limite de login da API. */
async function novaSessao(c, userId) {
  const token = hex(32);
  await c.query(`INSERT INTO sessions (id, user_id, token_hash, expires_at, reauthenticated_at) VALUES ($1, $2, $3, now() + interval '1 day', now() - interval '1 minute')`, [
    id(),
    userId,
    createHash("sha256").update(token).digest("hex"),
  ]);
  return token;
}

/** As ações sensíveis pedem senha recente: renova a das sessões do ensaio, um
 * minuto atrás (o relógio do banco pode estar à frente do processo). */
export const renovarSenhaRecente = (c, d) =>
  c.query("UPDATE sessions SET reauthenticated_at = now() - interval '1 minute' WHERE user_id = ANY($1)", [Object.values(d.contas).map((u) => u.id)]);

const CONCESSOES = {
  gerente: [
    "AGENDA_VISUALIZAR", "AGENDA_GERENCIAR", "AGENDAMENTO_CRIAR", "AGENDAMENTO_EDITAR", "AGENDAMENTO_CANCELAR", "CONSUMIDORES_VISUALIZAR", "CONSUMIDORES_GERENCIAR",
    "SERVICOS_VISUALIZAR", "SERVICOS_GERENCIAR", "PROFISSIONAIS_VISUALIZAR", "RECEBIMENTOS_VISUALIZAR", "RECEBIMENTOS_REGISTRAR", "ESTOQUE_VISUALIZAR", "ESTOQUE_GERENCIAR",
    "VENDAS_REGISTRAR", "VENDAS_RECEBER", "VENDAS_VISUALIZAR",
  ],
  semConfirmacao: ["SERVICOS_VISUALIZAR", "SERVICOS_GERENCIAR", "AGENDA_VISUALIZAR"],
  recepcao: ["VENDAS_REGISTRAR", "VENDAS_RECEBER"],
  profissional: ["ATENDIMENTO_PROPRIO_INICIAR", "ATENDIMENTO_PROPRIO_CONCLUIR", "COMISSOES_PROPRIAS_VISUALIZAR"],
  suspenso: ["AGENDA_VISUALIZAR"],
};

/**
 * Estabelecimento fictício completo, com um acesso de cada tipo do piloto,
 * pela API anterior. `semConfirmacao` é o gerente que o dono nunca confirmou:
 * o caso da correção de Serviços.
 */
export async function criarEstabelecimento(c, anteriorDir, { vendas = true, plano = "plan_pro" } = {}) {
  const { hashPassword } = await import(pathToFileURL(path.join(anteriorDir, "backend/dist/auth/password-hasher.js")).href);
  const senha = `senha-${hex(8)}`;
  const hash = await hashPassword(senha);
  const marca = `ensaio-lote-${hex(3)}`;
  const d = { marca, senha, tenantId: id(), contas: {}, n: 0, pedidos: 0 };
  await c.query("BEGIN");
  await c.query(
    `INSERT INTO tenants (id, slug, category, timezone, plan_id, status, access_legacy_since, is_test, team_user_limit)
     VALUES ($1, $2, 'BARBERSHOP', 'America/Sao_Paulo', $3, 'ACTIVE', now(), true, 20)`,
    [d.tenantId, marca, plano],
  );
  d.unitId = id();
  await c.query(`INSERT INTO units (id, tenant_id, name, address, timezone, is_primary) VALUES ($1, $2, 'Ensaio do lote', '', 'America/Sao_Paulo', true)`, [d.unitId, d.tenantId]);
  for (const f of vendas ? ["feat_estoque", "feat_vendas"] : []) {
    await c.query(`INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, $3, true)`, [id(), d.tenantId, f]);
  }
  const conta = async (k, papel) => {
    const u = (d.contas[k] = { id: id(), membershipId: papel ? id() : null, email: `${marca}-${k.toLowerCase()}@example.test`, nome: `Ensaio ${k}` });
    await c.query(`INSERT INTO users (id, name, email, status, email_verified, platform_role) VALUES ($1, $2, $3, 'ACTIVE', true, $4)`, [u.id, u.nome, u.email, k === "portal" ? "MASTER_OWNER" : null]);
    await c.query(`INSERT INTO credentials (id, user_id, password_hash, algorithm) VALUES ($1, $2, $3, 'argon2id')`, [id(), u.id, hash]);
    u.token = await novaSessao(c, u.id);
    if (papel === "DONO") await c.query(`INSERT INTO memberships (id, user_id, tenant_id, role) VALUES ($1, $2, $3, 'DONO')`, [u.membershipId, u.id, d.tenantId]);
  };
  await conta("dono", "DONO");
  await conta("portal", null);
  await c.query("COMMIT");

  const dono = sessao(d.contas.dono.token);
  const t = (p) => `/tenants/${d.tenantId}${p}`;
  d.corte = (await dono.ok("POST", t("/services"), { name: "Corte", durationMinutes: 30, priceCents: 5000 })).service.id;
  d.barba = (await dono.ok("POST", t("/services"), { name: "Barba", durationMinutes: 30, priceCents: 3500 })).service.id;
  d.ana = (await dono.ok("POST", t("/professionals"), { name: "Ana Ensaio", serviceIds: [d.corte, d.barba] })).professional.id;
  await dono.ok("PUT", t(`/professionals/${d.ana}/schedule`), { days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, intervals: [{ start: "08:00", end: "20:00" }] })) });
  await dono.ok("PUT", t("/public-booking"), { enabled: true });
  await dono.ok("PUT", t(`/commissions/settings/${d.ana}`), { receivesCommission: true, defaultRule: { kind: "PERCENTAGE", value: 4000 } });

  await c.query("BEGIN");
  for (const [k, papel, profissional] of [
    ["gerente", "GERENTE", null],
    ["semConfirmacao", "GERENTE", null],
    ["recepcao", "RECEPCIONISTA", null],
    ["profissional", "PROFISSIONAL", d.ana],
    ["suspenso", "GERENTE", null],
  ]) {
    await conta(k, papel);
    const u = d.contas[k];
    const confirmado = k !== "semConfirmacao";
    await c.query(
      `INSERT INTO memberships (id, user_id, tenant_id, role, professional_id, status, permissions_confirmed_at)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN now() END)`,
      [u.membershipId, u.id, d.tenantId, papel, profissional, k === "suspenso" ? "SUSPENDED" : "ACTIVE", confirmado],
    );
    for (const p of CONCESSOES[k]) {
      await c.query(`INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode) VALUES ($1, $2, $3, $4, 'GRANTED')`, [id(), d.tenantId, u.membershipId, p]);
    }
  }
  await c.query("COMMIT");
  if (vendas) {
    const cat = await dono.ok("POST", t("/stock/categories"), { name: "Cabelo" });
    d.categoria = cat.category?.id ?? cat.id;
    d.produto = await novoProduto(d, dono, "Pomada");
  }
  return d;
}

async function novoProduto(d, http, nome) {
  const r = await http.ok("POST", `/tenants/${d.tenantId}/stock/products`, {
    requestKey: chave(), name: `${nome} ${hex(2)}`, description: null, internalCode: `C-${hex(3)}`, categoryId: d.categoria, purpose: "VENDA", unit: "UN",
    minQuantityMilli: 2000, initialQuantityMilli: 500_000, salePriceCents: 2500,
  });
  return r.product.id;
}

/**
 * Um dia de uso, só por HTTP e com os corpos da versão anterior: cliente,
 * agenda, atendimento, recebimento e estorno, comissão, estoque, vendas,
 * permissões do gerente e acessos da equipe. Qualquer recusa inesperada para.
 */
export async function rotina(c, d) {
  const n = d.n++;
  await renovarSenhaRecente(c, d);
  const t = (p) => `/tenants/${d.tenantId}${p}`;
  const dono = sessao(d.contas.dono.token);
  const gerente = sessao(d.contas.gerente.token);
  const hoje = diaLocal(Date.now());

  const cliente = (await gerente.ok("POST", t("/consumers"), { name: `Cliente ${n}`, whatsapp: `11 9${String(70_000_000 + n)}`, requestKey: chave() })).consumer;
  const { updatedAt } = (await dono.ok("GET", t(`/consumers/${cliente.id}`))).consumer;
  await dono.ok("PATCH", t(`/consumers/${cliente.id}`), { name: `Cliente ${n} editado`, expectedUpdatedAt: updatedAt });

  // Agenda: criar, confirmar e cancelar um horário futuro.
  const futuro = new Date(`${diaLocal(Date.now() + (3 + n) * DIA)}T12:00:00.000Z`).toISOString();
  const reserva = (await gerente.ok("POST", t("/appointments"), { professionalId: d.ana, serviceIds: [d.corte, d.barba], startAt: futuro, consumer: { mode: "existing", consumerId: cliente.id } })).appointment;
  if (reserva.status === "PENDING") await dono.ok("POST", t(`/appointments/${reserva.id}/confirm`), { expectedStartAt: futuro });
  await dono.ok("POST", t(`/appointments/${reserva.id}/cancel`), { expectedStartAt: futuro });

  // Atendimento de ontem, concluído pelo profissional, recebido e estornado.
  const passado = new Date(new Date(`${diaLocal(Date.now() - (1 + Math.floor(n / 20)) * DIA)}T11:00:00.000Z`).getTime() + (n % 20) * 1_800_000);
  const atendimento = id();
  await c.query("BEGIN");
  await c.query(
    `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
     SELECT $1, $2, $3, id, name, whatsapp, $5, $6, $7, 'CONFIRMED' FROM consumers WHERE id = $4`,
    [atendimento, d.tenantId, d.unitId, cliente.id, d.ana, passado, new Date(passado.getTime() + 1_800_000)],
  );
  await c.query(
    `INSERT INTO appointment_items (id, tenant_id, appointment_id, service_id, duration_minutes_snapshot, price_cents_snapshot, position) VALUES ($1, $2, $3, $4, 30, 5000, 0)`,
    [id(), d.tenantId, atendimento, d.corte],
  );
  await c.query("COMMIT");
  const ana = sessao(d.contas.profissional.token);
  await ana.ok("POST", t(`/my-agenda/${atendimento}/start`), { expectedStartAt: passado.toISOString() });
  await ana.ok("POST", t(`/my-agenda/${atendimento}/complete`), { expectedStartAt: passado.toISOString() });
  const receber = () => gerente.ok("POST", t("/payments"), { requestKey: chave(), appointmentId: atendimento, amountCents: 5000, method: "PIX", receivedOn: hoje });
  const pago = await receber();
  await dono.ok("POST", t(`/payments/${pago.payment.id}/refund`), { reason: "Estorno do ensaio" });
  await receber();

  // Estoque e vendas.
  await gerente.ok("POST", t("/stock/movements"), { requestKey: chave(), productId: d.produto, kind: "ENTRADA_COMPRA", quantityMilli: 5000, expectedUnit: "UN", reason: "Compra do ensaio" });
  const item = { productId: d.produto, quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2500, unitPriceCents: 2500 };
  const vender = async (http, consumerId) => (await http.ok("POST", t("/sales"), { requestKey: chave(), consumerId, items: [item] })).sale.id;
  const recebida = await vender(gerente, cliente.id);
  const rv = await gerente.ok("POST", t(`/sales/${recebida}/payments`), { requestKey: chave(), method: "DINHEIRO", receivedOn: hoje, notes: null });
  await dono.ok("POST", t(`/sales/payments/${rv.payment.id}/refund`), { reason: "Estorno do ensaio" });
  await dono.ok("POST", t(`/sales/${recebida}/payments`), { requestKey: chave(), method: "PIX", receivedOn: hoje, notes: null });
  const cancelada = await vender(sessao(d.contas.recepcao.token), null);
  await dono.ok("POST", t(`/sales/${cancelada}/cancel`), { reason: "Cancelamento do ensaio" });

  // Equipe no modelo anterior: permissões do gerente, acesso novo e convite.
  const concedidas = (await dono.ok("GET", t("/team"))).accesses.find((a) => a.membershipId === d.contas.gerente.membershipId).grantedPermissions;
  const semUma = concedidas.filter((p) => p !== "SERVICOS_GERENCIAR");
  if (semUma.length === concedidas.length) parar("ERR_ROTINA o gerente perdeu uma permissão");
  await dono.ok("PUT", t(`/team/members/${d.contas.gerente.membershipId}/permissions`), { expectedGranted: concedidas, granted: semUma });
  await dono.ok("PUT", t(`/team/members/${d.contas.gerente.membershipId}/permissions`), { expectedGranted: semUma, granted: concedidas });
  const acesso = await dono.ok("POST", t("/team/staff-accounts"), { requestKey: chave(), role: "RECEPCIONISTA", name: `Recepção ${n}`, username: `r${n}-${hex(3)}`, permissions: ["VENDAS_REGISTRAR"], password: d.senha });
  const m = acesso.membershipId ?? acesso.access?.membershipId ?? acesso.member?.membershipId;
  await dono.ok("POST", t(`/team/members/${m}/suspend`), {});
  await dono.ok("POST", t(`/team/members/${m}/reactivate`), {});
  await dono.ok("DELETE", t(`/team/members/${m}`));

  // Leituras de cada papel.
  for (const p of ["/dashboard", "/commissions", "/payments", "/sales?scope=all", "/stock/products", "/consumers/page", "/professionals", "/services"]) await dono.ok("GET", t(p));
  for (const p of ["/services", "/sales?scope=all", `/appointments/range?from=${hoje}&to=${hoje}`]) await gerente.ok("GET", t(p));
  return { cliente: cliente.id, recebida };
}

/** Uma vez por janela: login de verdade, recusas, portal e público. */
export async function conferirBordas(d, { candidata }) {
  const falhas = [];
  const confere = (ok, texto) => ok || falhas.push(texto);
  const t = (p) => `/tenants/${d.tenantId}${p}`;
  const login = await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: WEB }, body: JSON.stringify({ login: d.contas.dono.email, password: d.senha }) });
  confere(login.status === 200, `login do dono: ${login.status}`);
  const semConfirmacao = await sessao(d.contas.semConfirmacao.token)("GET", t("/services"));
  confere(semConfirmacao.status === (candidata ? 403 : 200), `serviços para o gerente sem confirmação: ${semConfirmacao.status}`);
  const suspenso = await sessao(d.contas.suspenso.token)("GET", t("/appointments/range?from=2026-12-01&to=2026-12-02"));
  confere([401, 403, 404].includes(suspenso.status), `acesso suspenso: ${suspenso.status}`);
  const recepcao = await sessao(d.contas.recepcao.token)("GET", t("/team"));
  confere([403, 404].includes(recepcao.status), `equipe para a recepção: ${recepcao.status}`);
  const portal = sessao(d.contas.portal.token);
  for (const p of ["/platform/establishments", `/platform/establishments/${d.tenantId}`, `/platform/establishments/${d.tenantId}/subscription`, "/platform/addons"]) {
    const r = await portal("GET", p);
    confere(r.status === 200, `portal ${p.replace(d.tenantId, ":id")}: ${r.status}`);
  }
  const publico = await fetch(`${API}/public/${d.marca}`);
  confere(publico.status === 200, `agendamento público: ${publico.status}`);
  const pedido = await fetch(`${API}/public/${d.marca}/booking-requests`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: WEB },
    body: JSON.stringify({ serviceIds: [d.corte], professionalId: d.ana, startAt: `${diaLocal(Date.now() + 2 * DIA)}T${String(11 + d.pedidos++).padStart(2, "0")}:00:00.000Z`, name: "Visitante Ensaio", whatsapp: `11 97111${1000 + d.pedidos}`, idempotencyKey: chave() }),
  });
  confere(pedido.status < 300, `pedido público: ${pedido.status}`);
  const areas = (await sessao(d.contas.dono.token)("GET", "/auth/me")).corpo?.contexts?.find((x) => x.tenantId === d.tenantId)?.areas ?? [];
  confere(areas.includes("VENDAS_NOVA"), `sessão do dono com ${areas.length} áreas`);
  confere(!areas.some((a) => a.startsWith("CAIXA")), "sessão com área de caixa");
  if (candidata) {
    const caixa = await sessao(d.contas.dono.token)("POST", t("/cash-control/activate"), { requestKey: chave(), expectedVersion: "x", choices: [] });
    confere(caixa.status === 409 && caixa.corpo?.code === "ATIVACAO_INDISPONIVEL", `ativação do caixa: ${caixa.status} ${caixa.corpo?.code}`);
  }
  return falhas;
}

/** Venda e recebimento em dinheiro pela tela nova do Balcão: o uso
 * comum dela não pode fechar o retorno. */
export async function venderNoBalcao(c, d) {
  const { chromium } = createRequire(path.join(RAIZ, "package.json"))("@playwright/test");
  const contar = async () => (await c.query("SELECT (SELECT count(*) FROM sales WHERE tenant_id = $1)::int AS v, (SELECT count(*) FROM sale_payments WHERE tenant_id = $1)::int AS r", [d.tenantId])).rows[0];
  const antes = await contar();
  const navegador = await chromium.launch();
  try {
    const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addCookies([{ name: "session_token", value: d.contas.gerente.token, url: WEB, httpOnly: true, sameSite: "Lax" }]);
    const p = await ctx.newPage();
    p.setDefaultTimeout(20_000);
    await p.goto(`${WEB}/conta/balcao`);
    await p.getByTestId("bloco-do-catalogo").filter({ hasText: "Cabelo" }).click();
    await p.getByRole("button", { name: /^Adicionar Pomada/ }).first().click();
    await p.getByTestId("confirmar-venda").click();
    await p.getByTestId("forma-recebimento-venda").selectOption("DINHEIRO");
    await p.getByTestId("confirmar-recebimento-venda").click();
    await p.getByTestId("receber-venda").waitFor({ state: "detached" });
  } catch (e) {
    return [`venda no Balcão: ${String(e.message).slice(0, 160)}`];
  } finally {
    await navegador.close();
  }
  const depois = await contar();
  return depois.v === antes.v + 1 && depois.r === antes.r + 1 ? [] : ["venda no Balcão: não ficou gravada e recebida"];
}

const PAGINAS = {
  dono: [
    "/conta/visao-geral", "/conta/agendamentos", "/conta/agendamentos/solicitacoes", "/conta/clientes", "/conta/clientes/:cliente", "/conta/comissoes", "/conta/recebimentos", "/conta/vendas", "/conta/vendas/:venda",
    "/conta/estoque/produtos", "/conta/estoque/movimentacoes", "/conta/estoque/categorias", "/conta/configuracoes", "/conta/configuracoes/equipe", "/conta/configuracoes/servicos",
    "/conta/configuracoes/profissionais", "/conta/configuracoes/estabelecimento",
  ],
  gerente: ["/conta/agendamentos", "/conta/clientes", "/conta/configuracoes/servicos", "/conta/recebimentos", "/conta/vendas", "/conta/estoque/produtos"],
  recepcao: ["/conta/vendas"],
  profissional: ["/conta/minha-agenda", "/conta/minha-agenda/comissoes"],
  portal: ["/portal/visao-geral", "/portal/estabelecimentos", "/portal/estabelecimentos/:estabelecimento", "/portal/planos", "/portal/usuarios"],
};
/** Só existem no web da candidata. */
const PAGINAS_NOVAS = { dono: ["/conta/balcao", "/conta/venda-digitada", "/conta/a-receber"] };

/** Abre cada tela com a sessão de cada papel. Reprova erro de JavaScript,
 * resposta da API com erro, tela sem título e saída inesperada da página. */
export async function conferirTelas(d, uso, { webNovo }) {
  const { chromium } = createRequire(path.join(RAIZ, "package.json"))("@playwright/test");
  const falhas = [];
  const navegador = await chromium.launch();
  let abertas = 0;
  try {
    for (const papel of Object.keys(PAGINAS)) {
      const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addCookies([{ name: "session_token", value: d.contas[papel].token, url: WEB, httpOnly: true, sameSite: "Lax" }]);
      for (const modelo of [...PAGINAS[papel], ...(webNovo ? (PAGINAS_NOVAS[papel] ?? []) : [])]) {
        const caminho = modelo.replace(":cliente", uso.cliente).replace(":venda", uso.recebida).replace(":estabelecimento", d.tenantId);
        const p = await ctx.newPage();
        const problemas = [];
        p.on("pageerror", (e) => problemas.push(`erro na página: ${e.message.slice(0, 120)}`));
        p.on("response", (r) => {
          const u = new URL(r.url());
          if (u.pathname.startsWith("/agenda_api") && r.status() >= 400) problemas.push(`${r.status()} ${u.pathname.replace(/e[0-9a-f]{22}/g, ":id")}`);
        });
        try {
          await p.goto(`${WEB}${caminho}`);
          await p.getByRole("heading", { level: 1 }).first().waitFor({ state: "visible", timeout: 20_000 });
          await p.waitForLoadState("networkidle");
          if (new URL(p.url()).pathname !== caminho) problemas.push(`foi para ${new URL(p.url()).pathname}`);
          const alertas = (await p.locator("[role=alert]:not(#__next-route-announcer__)").allInnerTexts()).filter((x) => x.trim());
          if (alertas.length) problemas.push(`aviso na tela: ${alertas[0].slice(0, 100)}`);
        } catch (e) {
          problemas.push(String(e.message).split("\n")[0].slice(0, 160));
        }
        abertas++;
        for (const x of new Set(problemas)) falhas.push(`${papel} ${modelo}: ${x}`);
        await p.close();
      }
      await ctx.close();
    }
    const p = await navegador.newPage();
    await p.goto(`${WEB}/agendar/${d.marca}`);
    await p.getByTestId("lista-servicos-publicos").getByRole("button", { name: /Corte/ }).first().waitFor({ timeout: 20_000 }).catch(() => falhas.push("visitante: agendamento público não abriu"));
  } finally {
    await navegador.close();
  }
  log(`  telas: ${abertas + 1} abertas, ${falhas.length} falha(s)`);
  return falhas;
}
