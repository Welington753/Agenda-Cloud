// CAIXAS INDEPENDENTES, de ponta a ponta, pela tela, contra o backend real e o
// PostgreSQL DESCARTÁVEL (docs/plans/permissoes-individuais.md, seção 4, no
// layout do protótipo do PDV, docs/plans/pdv-balcao.md, seção 9). Contas e
// dados fictícios.
//
// A API desta invocação sobe com UM estabelecimento liberado
// (CASH_CONTROL_ACTIVATION_TENANTS, um identificador ainda não usado no banco;
// passo próprio no CI), que a fixture cria com esse identificador. O controle é
// desativado no fim, com todos os caixas fechados.
//
// 0. Outro dono, com Vendas e fora da lista: sem a opção em Configurações, a
//    tela pelo endereço direto só informa e a chamada direta é recusada.
// 1. Sem o controle, Ana (vende e recebe) não vê Meu caixa e recebe como
//    sempre, sem caixa.
// 2. O dono ativa: escolhe para Ana "opera o próprio caixa" (fecha, entrada,
//    sangria somente com autorização). Nada vem marcado.
// 3. Ana, no celular: sem caixa aberto, o recebimento é recusado; abre o caixa
//    com R$ 100,00; vende e recebe em dinheiro com R$ 30,00 entregues (troco
//    R$ 5,00, a gaveta sobe só R$ 25,00); faz sangria autorizada pelo dono;
//    confere e fecha contando R$ 100,00 (falta R$ 5,00). Depois de fechar, não
//    consulta mais o caixa, nem pela API.
// 4. O dono, em Caixas, vê o caixa fechado com a fotografia e as
//    movimentações; desativa o controle.
//
// Invocação própria (`npm run test:browser:caixa`): 2 aceites de convite e 1 login.
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-caixa-1";
const SENHA_VIZINHO = "senha-do-vizinho-caixa-3";
const LIBERADO = process.env.CASH_CONTROL_ACTIVATION_TENANTS ?? "";
const SENHA_ANA = "senha-da-ana-caixa-2";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const reais = (texto: string) => new RegExp(`R\\$\\s${texto.replace(".", "\\.")}`);

/** Sem rolagem horizontal em 1280, 390 e 360 px, claro e escuro, com as
 * capturas do computador (1280, claro) e do celular (390, escuro). */
async function semRolagemHorizontal(page: Page, nome: string) {
  const original = page.viewportSize();
  for (const tema of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: tema });
    for (const width of [1280, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${nome} ${tema} ${width}`).toBe(true);
      if (tema === "light" && width === 1280) await page.screenshot({ path: test.info().outputPath(`${nome}-computador.png`), fullPage: true });
      if (tema === "dark" && width === 390) await page.screenshot({ path: test.info().outputPath(`${nome}-celular.png`), fullPage: true });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(original ?? { width: 1280, height: 844 });
}

async function confirmarSenhaSePedir(page: Page, senha: string) {
  const dialogo = page.getByTestId("confirmar-senha");
  const apareceu = await dialogo
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (apareceu) {
    await page.getByLabel("Sua senha", { exact: true }).fill(senha);
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
  }
}

/** Dono de outro estabelecimento, com o adicional Vendas e fora da lista. */
async function vizinhoNaoAtiva(browser: Browser, marca: string, contratar: (tenantId: string) => Promise<void>) {
  const contexto = await browser.newContext();
  try {
    const page = await contexto.newPage();
    const { tenant } = await criarContaDeTeste(page.request, {
      ownerName: "Vera Vizinha",
      businessName: `${marca} Vizinha`,
      email: `${marca}-vizinha@example.test`,
      password: SENHA_VIZINHO,
    });
    await contratar(tenant.id);
    await page.goto("/conta/configuracoes");
    await expect(page.getByRole("heading", { name: "Configurações", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: /Recebimentos de atendimentos/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Controle de caixa/ })).toHaveCount(0);
    await page.goto("/conta/configuracoes/caixa");
    await expect(page.getByTestId("ativacao-indisponivel")).toBeVisible();
    await expect(page.getByTestId("confirmar-ativacao")).toHaveCount(0);

    const controle = `${API_DE_TESTE}/tenants/${tenant.id}/cash-control`;
    expect((await page.request.post(`${API_DE_TESTE}/platform/reauth`, { data: { password: SENHA_VIZINHO } })).status()).toBe(204);
    const { version } = (await (await page.request.get(`${controle}/activation-preview`)).json()) as { version: string };
    const direta = await page.request.post(`${controle}/activate`, { data: { requestKey: chave(), expectedVersion: version, choices: [] } });
    expect(direta.status()).toBe(409);
    expect(((await direta.json()) as { code: string }).code).toBe("ATIVACAO_INDISPONIVEL");
    expect((await (await page.request.get(controle)).json()) as object).toMatchObject({ enabled: false, activationReleased: false, addonContracted: true });
  } finally {
    await contexto.close();
  }
}

async function celular(browser: Browser) {
  const contexto = await browser.newContext({ ...devices["Pixel 7"] });
  return { contexto, page: await contexto.newPage() };
}

test("dono ativa o controle; funcionária abre, recebe com troco, faz sangria autorizada e fecha; dono confere em Caixas", async ({ page, browser }) => {
  test.setTimeout(240_000);
  expect(LIBERADO, "defina CASH_CONTROL_ACTIVATION_TENANTS com um identificador novo (24 letras minúsculas e números)").toMatch(/^[a-z0-9]{24}$/);
  const marca = `cx-${id()}`;
  const loginAna = `ana@${marca}`;
  const db = await conectarBancoDeTeste();
  let estabelecimento: string | undefined;
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Rafael Costa",
      businessName: `${marca} Barbearia`,
      email: `${marca}-dono@example.test`,
      password: SENHA_DONO,
      tenantId: LIBERADO,
    });
    const tenantId = dono.tenant.id;
    estabelecimento = tenantId;
    const contratar = async (tenant: string) => {
      for (const recurso of ["feat_estoque", "feat_vendas", "feat_pagamentos"]) {
        await db.query(
          `INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, $3, true)
           ON CONFLICT (tenant_id, feature_id) DO UPDATE SET enabled = true`,
          [id(), tenant, recurso],
        );
      }
    };
    await contratar(tenantId);

    // -------------------------------- 0. quem não está na lista não ativa
    await vizinhoNaoAtiva(browser, marca, contratar);

    const base = `${API_DE_TESTE}/tenants/${tenantId}`;
    const categoria = await page.request.post(`${base}/stock/categories`, { data: { name: "Cabelo" } });
    expect(categoria.status(), await categoria.text()).toBe(200);
    const categoryId = ((await categoria.json()) as { id: string }).id;
    const pomada = await page.request.post(`${base}/stock/products`, {
      data: {
        requestKey: chave(),
        name: "Pomada modeladora",
        description: null,
        internalCode: null,
        categoryId,
        purpose: "VENDA",
        unit: "UN",
        minQuantityMilli: 0,
        initialQuantityMilli: 20_000,
        salePriceCents: 2500,
      },
    });
    expect(pomada.status(), await pomada.text()).toBe(200);
    const pomadaId = ((await pomada.json()) as { product: { id: string } }).product.id;
    const reauth = await page.request.post(`${API_DE_TESTE}/platform/reauth`, { data: { password: SENHA_DONO } });
    expect(reauth.status(), await reauth.text()).toBe(204);
    const ana = await page.request.post(`${base}/team/individual-accounts`, {
      data: {
        requestKey: chave(),
        name: "Ana Lima",
        username: loginAna,
        password: SENHA_ANA,
        jobTitle: "Recepcionista",
        professionalId: null,
        granted: ["VENDAS_REGISTRAR", "VENDAS_RECEBER", "VENDAS_VISUALIZAR"],
      },
    });
    expect(ana.status(), await ana.text()).toBe(200);
    const anaMembership = ((await ana.json()) as { membershipId: string }).membershipId;

    // -------------------------------- 1. sem o controle, nada muda
    const meuCaixaAntes = await page.request.get(`${base}/cash-sessions/current`);
    expect(((await meuCaixaAntes.json()) as { cashControl: boolean }).cashControl).toBe(false);

    // -------------------------------- 2. o dono ativa o controle de caixa
    await page.goto("/conta/configuracoes");
    await page.getByRole("link", { name: /Controle de caixa/ }).click();
    await expect(page.getByTestId("estado-do-controle")).toContainText("Desativado");
    const pessoa = page.getByTestId("pessoa-da-ativacao").filter({ hasText: "Ana Lima" });
    await expect(pessoa).toContainText("recebe vendas");
    // Nada vem marcado: sem escolha, não ativa.
    await expect(page.getByTestId("confirmar-ativacao")).toBeDisabled();
    await expect(page.getByTestId("resumo-da-ativacao")).toContainText("Falta escolher para: Ana Lima");
    await pessoa.getByLabel("Opera o próprio caixa").check();
    await pessoa.getByLabel("Fecha o próprio caixa").check();
    await pessoa.getByLabel("Registra entrada de dinheiro").check();
    await pessoa.getByLabel("Sangria").selectOption("COM_AUTORIZACAO");
    await expect(page.getByTestId("resumo-da-ativacao")).toContainText("Passam a operar caixa: Ana Lima");
    await semRolagemHorizontal(page, "1-ativacao");
    await page.getByTestId("confirmar-ativacao").click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(page.getByTestId("estado-do-controle")).toContainText("Ativo desde");
    const linhasDaAna = (
      await db.query(
        `SELECT permission::text || ':' || mode::text AS l FROM membership_permission_overrides WHERE membership_id = $1 AND permission::text LIKE 'CAIXA%' ORDER BY 1`,
        [anaMembership],
      )
    ).rows.map((r: { l: string }) => r.l);
    expect(linhasDaAna).toEqual(["CAIXA_ABRIR:GRANTED", "CAIXA_ENTRADA:GRANTED", "CAIXA_FECHAR:GRANTED", "CAIXA_SANGRIA:APPROVAL"]);

    // -------------------------------- 3. Ana opera o próprio caixa no celular
    const c = await celular(browser);
    const cp = c.page;
    try {
      await cp.goto("/login");
      await cp.getByLabel("E-mail ou login").fill(loginAna);
      await cp.getByLabel("Senha", { exact: true }).fill(SENHA_ANA);
      await cp.getByRole("button", { name: "Entrar" }).click();
      await expect(cp).toHaveURL(/\/conta\//);

      // Sem caixa aberto, receber é recusado com o código próprio.
      const vendaSemCaixa = await cp.request.post(`${base}/sales`, {
        data: {
          requestKey: chave(),
          consumerId: null,
          items: [{ productId: pomadaId, quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2500, unitPriceCents: 2500 }],
        },
      });
      expect(vendaSemCaixa.status(), await vendaSemCaixa.text()).toBe(200);
      const vendaSemCaixaId = ((await vendaSemCaixa.json()) as { sale: { id: string } }).sale.id;
      const recusado = await cp.request.post(`${base}/sales/${vendaSemCaixaId}/payments`, {
        data: { requestKey: chave(), method: "PIX", receivedOn: hoje() },
      });
      expect(recusado.status()).toBe(409);
      expect(((await recusado.json()) as { code: string }).code).toBe("CAIXA_NAO_ABERTO");

      // Abre o caixa com R$ 100,00.
      await cp.goto("/conta/caixa");
      await expect(cp.getByText("Seu caixa está fechado")).toBeVisible();
      await cp.getByTestId("valor-inicial").fill("100,00");
      await cp.getByTestId("confirmar-abrir").click();
      await expect(cp.getByTestId("meu-caixa-aberto")).toBeVisible();
      await expect(cp.getByTestId("numero-gaveta")).toHaveText(reais("100,00"));

      // Vende e recebe em dinheiro: entregue R$ 30,00, troco R$ 5,00.
      await cp.goto("/conta/balcao");
      await cp.getByTestId("busca-do-balcao").fill("Pomada");
      await cp.getByRole("button", { name: "Adicionar Pomada modeladora" }).click();
      await cp.getByTestId("resumo-do-carrinho").click();
      await cp.getByTestId("confirmar-venda").click();
      await expect(cp.getByTestId("venda-concluida")).toBeVisible();
      await cp.getByTestId("forma-recebimento-venda").selectOption("DINHEIRO");
      await cp.getByTestId("valor-entregue").fill("20,00");
      await expect(cp.getByTestId("receber-venda").getByRole("alert")).toContainText("não pode ser menor que o total");
      await cp.getByTestId("valor-entregue").fill("30,00");
      await expect(cp.getByTestId("troco")).toContainText(reais("5,00"));
      await cp.getByTestId("confirmar-recebimento-venda").click();
      await expect(cp.getByTestId("recebimento-registrado")).toContainText(reais("25,00"));

      // A gaveta sobe só o valor da venda; o movimento mostra entregue e troco.
      await cp.goto("/conta/caixa");
      await expect(cp.getByTestId("numero-gaveta")).toHaveText(reais("125,00"));
      await expect(cp.getByTestId("ticket-medio")).toHaveText(reais("25,00"));
      await expect(cp.getByTestId("movimento").first()).toContainText("entregue R$ 30,00, troco R$ 5,00");

      // Sangria somente com autorização: o dono digita a senha dele.
      await cp.getByTestId("abrir-painel-movimento").click();
      await cp.getByTestId("tipo-SANGRIA").click();
      await cp.getByTestId("valor-movimento").fill("200,00");
      await expect(cp.getByTestId("painel-movimento")).toContainText("Sangria maior que o dinheiro esperado na gaveta");
      await cp.getByTestId("valor-movimento").fill("20,00");
      await cp.getByTestId("observacao-movimento").fill("Depósito no cofre");
      const painel = cp.getByTestId("autorizacao-pontual");
      await expect(painel.getByTestId("resumo-da-autorizacao")).toContainText("Sangria do caixa");
      await expect(cp.getByTestId("registrar-movimento")).toBeDisabled();
      await painel.getByTestId("autorizador").selectOption({ label: "Rafael Costa" });
      await painel.getByTestId("senha-do-autorizador").fill("senha-errada-123");
      await cp.getByTestId("registrar-movimento").click();
      await expect(cp.getByTestId("erro-movimento")).toContainText("Autorização não aceita");
      await painel.getByTestId("senha-do-autorizador").fill(SENHA_DONO);
      await cp.getByTestId("registrar-movimento").click();
      await expect(cp.getByTestId("numero-gaveta")).toHaveText(reais("105,00"));
      await expect(cp.getByTestId("movimento").first()).toContainText("autorizado por Rafael Costa");
      await semRolagemHorizontal(cp, "2-meu-caixa-aberto");

      // Conferência e fechamento: contado R$ 100,00, falta R$ 5,00.
      await cp.getByTestId("abrir-painel-fechar").click();
      await cp.getByTestId("valor-contado").fill("100,00");
      await expect(cp.getByTestId("diferenca")).toHaveText("Falta R$ 5,00");
      await cp.getByTestId("encerrar-caixa").click();
      await expect(cp.getByTestId("ultimo-fechado")).toContainText("nº 1");
      const [caixa] = (await db.query("SELECT id, difference_cents::int AS d, expected_cash_cents::int AS e FROM cash_sessions WHERE tenant_id = $1", [tenantId])).rows;
      expect({ d: caixa.d, e: caixa.e }).toEqual({ d: -500, e: 10500 });
      // Depois de fechar, a funcionária não consulta o caixa, nem pelo endereço direto da API.
      expect((await cp.request.get(`${base}/cash-sessions/${caixa.id}`)).status()).toBe(404);
      expect((await cp.request.get(`${base}/cash-sessions`)).status()).toBe(403);
    } finally {
      await c.contexto.close();
    }

    // -------------------------------- 4. o dono confere em Caixas e desativa
    await page.goto("/conta/caixas");
    const item = page.getByTestId("item-caixa").filter({ hasText: "Caixa nº 1" });
    await expect(item).toContainText("Ana Lima");
    await expect(item).toContainText("Falta R$ 5,00");
    await item.click();
    await expect(page.getByTestId("situacao-do-caixa")).toHaveText("Fechado");
    await expect(page.getByTestId("diferenca-do-fechamento")).toHaveText("Falta R$ 5,00");
    await expect(page.getByTestId("detalhe-do-caixa").getByTestId("movimento")).toHaveCount(2);
    await semRolagemHorizontal(page, "3-caixas-do-dono");

    await page.goto("/conta/configuracoes/caixa");
    await page.getByTestId("desativar-controle").click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(page.getByTestId("estado-do-controle")).toContainText("Desativado");
    estabelecimento = undefined;
  } finally {
    // Se algo falhou no meio, o estabelecimento fictício não fica com o
    // controle ativo para as suítes seguintes no mesmo banco.
    if (estabelecimento) {
      await db.query(
        `UPDATE tenants SET cash_control_enabled_at = NULL, cash_control_enabled_by_user_id = NULL, cash_control_request_key = NULL WHERE id = $1`,
        [estabelecimento],
      );
      await db.query(`UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = $1 AND role = 'GERENTE' AND status = 'ACTIVE'`, [estabelecimento]);
    }
    await db.end();
  }
});
