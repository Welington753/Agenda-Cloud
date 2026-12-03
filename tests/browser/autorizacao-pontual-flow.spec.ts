// Três níveis e AUTORIZAÇÃO PONTUAL, de ponta a ponta, pela tela, contra o
// backend real e o PostgreSQL DESCARTÁVEL (docs/plans/permissoes-individuais.md,
// etapa 4). Contas e dados fictícios.
//
// 1. O dono cria o acesso de Carla na matriz individual: registrar e consultar
//    vendas permitidos; cancelar, estornar e alterar preço "somente com
//    autorização"; consultar recebimentos de atendimentos e o estorno deles
//    também só com autorização. Gil (criado pela API) autoriza só
//    cancelamentos.
// 2. Carla, no celular, vende com preço diferente do sugerido: a tela mostra
//    ação, valor, registro e quem executa; o dono digita a senha dele; a venda
//    grava quem autorizou.
// 3. Cancelamento: senha incorreta recusada; Gil perde o "autorizar" com a
//    janela aberta e é recusado; Carla não aparece na lista e a autoaprovação
//    pela API é recusada; com o dono, executa e mostra quem autorizou.
// 4. Reutilização: repetir o mesmo pedido devolve o gravado (sem efeito
//    novo); outra venda sem autorização é recusada; o estorno autorizado não
//    autoriza o cancelamento, que pede outra autorização.
// 5. Estorno de recebimento de atendimento com autorização.
// 6. Isolamento: o dono de outro estabelecimento não autoriza aqui, e Carla
//    não opera lá.
//
// Invocação própria (`npm run test:browser:autorizacao`): 2 aceites de
// convite e 1 login.
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-autoriza-1";
const SENHA_CARLA = "senha-da-carla-caixa-2";
const SENHA_GIL = "senha-do-gil-autoriza-1";
const SENHA_VIZINHA = "senha-da-vizinha-teste-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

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

async function celular(browser: Browser) {
  const contexto = await browser.newContext({ ...devices["Pixel 7"] });
  return { contexto, page: await contexto.newPage() };
}

test("dono configura três níveis; funcionária executa com a senha de outra pessoa; recusas, reutilização e isolamento", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const marca = `aut-${id()}`;
  const loginCarla = `carla@${marca}`;
  const loginGil = `gil@${marca}`;
  const db = await conectarBancoDeTeste();
  let estabelecimento: string | undefined;
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dona Autoriza",
      businessName: `${marca} Loja`,
      email: `${marca}-dona@example.test`,
      password: SENHA_DONO,
    });
    const tenantId = dono.tenant.id;
    estabelecimento = tenantId;
    for (const recurso of ["feat_estoque", "feat_vendas", "feat_pagamentos"]) {
      await db.query(
        `INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, $3, true)
         ON CONFLICT (tenant_id, feature_id) DO UPDATE SET enabled = true`,
        [id(), tenantId, recurso],
      );
    }
    const base = `${API_DE_TESTE}/tenants/${tenantId}`;
    const categoria = await page.request.post(`${base}/stock/categories`, { data: { name: "Cabelo" } });
    expect(categoria.status(), await categoria.text()).toBe(200);
    const categoryId = ((await categoria.json()) as { id: string }).id;
    const shampoo = await page.request.post(`${base}/stock/products`, {
      data: {
        requestKey: chave(),
        name: "Shampoo neutro",
        description: null,
        internalCode: null,
        categoryId,
        purpose: "VENDA",
        unit: "UN",
        minQuantityMilli: 0,
        initialQuantityMilli: 50_000,
        salePriceCents: 2500,
      },
    });
    expect(shampoo.status(), await shampoo.text()).toBe(200);
    const shampooId = ((await shampoo.json()) as { product: { id: string } }).product.id;
    const membershipDe = async (userId: string) =>
      (await db.query("SELECT id FROM memberships WHERE user_id = $1 AND tenant_id = $2", [userId, tenantId])).rows[0].id as string;
    const donoMembership = await membershipDe(dono.user.id);

    // Gil, pela API: cancela direto e autoriza cancelamentos de outras pessoas.
    const reauth = await page.request.post(`${API_DE_TESTE}/platform/reauth`, { data: { password: SENHA_DONO } });
    expect(reauth.status(), await reauth.text()).toBe(204);
    const gil = await page.request.post(`${base}/team/individual-accounts`, {
      data: {
        requestKey: chave(),
        name: "Gil Martins",
        username: loginGil,
        password: SENHA_GIL,
        jobTitle: "Gerente da loja",
        professionalId: null,
        granted: ["VENDAS_CANCELAR", "VENDAS_VISUALIZAR", "VENDAS_CANCELAR_AUTORIZAR"],
      },
    });
    expect(gil.status(), await gil.text()).toBe(200);
    const gilMembership = ((await gil.json()) as { membershipId: string }).membershipId;

    // ------------------------------- 1. o dono configura Carla na matriz
    await page.goto("/conta/configuracoes/equipe");
    await page.getByRole("main").getByRole("button", { name: "Criar acesso", exact: true }).click();
    const form = page.getByTestId("criar-acesso-individual");
    await form.getByLabel("Nome da pessoa").fill("Carla Souza");
    await form.getByTestId("cargo-individual").fill("Caixa");
    await form.getByLabel("Login").fill(loginCarla);
    await form.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
    await form.getByLabel("Confirmar senha").fill(SENHA_CARLA);
    const caixa = (p: string) => form.getByTestId(`individual-${p}`).getByRole("checkbox");
    const nivel = (p: string, n: "BLOQUEADA" | "AUTORIZACAO" | "PERMITIDA") => form.getByTestId(`nivel-${p}-${n}`);
    await caixa("VENDAS_REGISTRAR").check();
    // Estornar com autorização traz a consulta geral (dependência) como permitida.
    await nivel("VENDAS_ESTORNAR_RECEBIMENTO", "AUTORIZACAO").check();
    await expect(caixa("VENDAS_VISUALIZAR")).toBeChecked();
    await expect(caixa("VENDAS_VISUALIZAR")).toBeDisabled();
    await nivel("VENDAS_CANCELAR", "AUTORIZACAO").check();
    await nivel("VENDAS_ALTERAR_PRECO", "AUTORIZACAO").check();
    await nivel("RECEBIMENTOS_ESTORNAR", "AUTORIZACAO").check();
    await expect(caixa("RECEBIMENTOS_VISUALIZAR")).toBeChecked();
    // Autorizar exige a ação permitida diretamente: com cancelar em
    // autorização, "Autorizar cancelamentos" fica fora do resumo.
    const resumo = form.getByTestId("resumo-individual");
    await expect(resumo).toContainText("cancelar vendas (somente com autorização)");
    await expect(resumo).toContainText("estornar recebimentos de vendas (somente com autorização)");
    await expect(resumo).not.toContainText("autorizar");
    await semRolagemHorizontal(page, "1-dono-tres-niveis");
    await form.getByRole("button", { name: "Criar acesso" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(page.getByTestId("acesso-criado-usuario")).toHaveText(loginCarla);
    await page.getByTestId("acesso-individual-criado").getByRole("button", { name: "Concluir" }).click();
    const [carla] = (
      await db.query("SELECT m.id, m.user_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.username = $1", [loginCarla])
    ).rows as { id: string; user_id: string }[];
    const linhasDaCarla = (
      await db.query(
        `SELECT permission::text || ':' || mode::text AS l FROM membership_permission_overrides WHERE membership_id = $1 ORDER BY 1`,
        [carla.id],
      )
    ).rows.map((r: { l: string }) => r.l);
    expect(linhasDaCarla).toEqual([
      "AGENDA_VISUALIZAR:GRANTED",
      "PROFISSIONAIS_VISUALIZAR:GRANTED",
      "RECEBIMENTOS_ESTORNAR:APPROVAL",
      "RECEBIMENTOS_VISUALIZAR:GRANTED",
      "VENDAS_ALTERAR_PRECO:APPROVAL",
      "VENDAS_CANCELAR:APPROVAL",
      "VENDAS_ESTORNAR_RECEBIMENTO:APPROVAL",
      "VENDAS_REGISTRAR:GRANTED",
      "VENDAS_VISUALIZAR:GRANTED",
    ]);

    // ------------------------------- 2. Carla vende com preço alterado
    const c = await celular(browser);
    const cp = c.page;
    try {
      await cp.goto("/login");
      await cp.getByLabel("E-mail ou login").fill(loginCarla);
      await cp.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
      await cp.getByRole("button", { name: "Entrar" }).click();
      await expect(cp).toHaveURL(/\/conta\//);
      // Nova venda no Balcão, pela busca em todas as categorias.
      await cp.goto("/conta/balcao");
      await cp.getByTestId("busca-do-balcao").fill("Shampoo neutro");
      await cp.getByRole("button", { name: "Adicionar Shampoo neutro" }).click();
      // No celular, o carrinho é a outra vista: o resumo acima da barra de áreas abre.
      await cp.getByTestId("resumo-do-carrinho").click();
      const linha = cp.getByTestId("linha-venda").filter({ hasText: "Shampoo neutro" });
      await linha.getByTestId("preco-linha").fill("30,00");
      const painel = cp.getByTestId("autorizacao-pontual");
      await expect(painel.getByTestId("resumo-da-autorizacao")).toContainText("Vender com preço diferente do sugerido");
      await expect(painel.getByTestId("resumo-da-autorizacao")).toContainText("Shampoo neutro a R$");
      await expect(painel.getByTestId("resumo-da-autorizacao")).toContainText("Carla Souza");
      await expect(cp.getByTestId("confirmar-venda")).toBeDisabled();
      // Na lista: o dono (pode tudo) e mais ninguém (Gil não autoriza preço; Carla nunca).
      await expect(painel.getByTestId("autorizador").locator("option")).toHaveText(["Escolha", "Dona Autoriza"]);
      await painel.getByTestId("autorizador").selectOption({ label: "Dona Autoriza" });
      await painel.getByTestId("senha-do-autorizador").fill(SENHA_DONO);
      await semRolagemHorizontal(cp, "2-funcionaria-preco-com-autorizacao");
      await cp.getByTestId("confirmar-venda").click();
      await expect(cp.getByTestId("venda-concluida")).toBeVisible();
      const [vendaComPreco] = (
        await db.query("SELECT price_approved_by_user_id, total_cents::int AS total FROM sales WHERE tenant_id = $1 AND recorded_by_user_id = $2", [
          tenantId,
          carla.user_id,
        ])
      ).rows;
      expect(vendaComPreco).toEqual({ price_approved_by_user_id: dono.user.id, total: 3000 });

      // ------------------------------- 3. cancelamento com autorização
      const vender = async () => {
        const r = await cp.request.post(`${base}/sales`, {
          data: {
            requestKey: chave(),
            consumerId: null,
            items: [{ productId: shampooId, quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2500, unitPriceCents: 2500 }],
          },
        });
        expect(r.status(), await r.text()).toBe(200);
        return ((await r.json()) as { sale: { id: string } }).sale.id;
      };
      const situacao = async (saleId: string) =>
        (await db.query("SELECT status, cancel_approved_by_user_id FROM sales WHERE id = $1", [saleId])).rows[0];
      const vendaB = await vender();
      await cp.goto(`/conta/vendas/${vendaB}`);
      await cp.getByTestId("cancelar-venda").click();
      await expect(cp.getByTestId("cancelar-venda")).toHaveText("Cancelar venda (com autorização)");
      const resumoB = cp.getByTestId("resumo-da-autorizacao");
      await expect(resumoB).toContainText("Cancelar venda");
      await expect(resumoB).toContainText("R$");
      await expect(resumoB).toContainText(vendaB.slice(-6));
      await expect(resumoB).toContainText("Carla Souza");
      await cp.getByTestId("motivo-correcao").fill("Cliente desistiu");
      const quem = cp.getByTestId("autorizador");
      await expect(quem.locator("option")).toHaveText(["Escolha", "Dona Autoriza", "Gil Martins"]);
      // Senha incorreta: recusada, nada gravado, e a senha sai do campo.
      await quem.selectOption({ label: "Dona Autoriza" });
      await cp.getByTestId("senha-do-autorizador").fill("senha-errada-123");
      await cp.getByTestId("confirmar-correcao").click();
      await expect(cp.getByTestId("erro-correcao")).toContainText("Autorização não aceita");
      await expect(cp.getByTestId("senha-do-autorizador")).toHaveValue("");
      expect(await situacao(vendaB)).toEqual({ status: "ATIVA", cancel_approved_by_user_id: null });
      await semRolagemHorizontal(cp, "3-senha-incorreta");
      // Autorizador sem permissão: o dono tira o "autorizar" de Gil com a janela aberta.
      const visao = await page.request.get(`${base}/team`);
      const acessoGil = ((await visao.json()) as { accesses: { membershipId: string; accessVersion: string }[] }).accesses.find(
        (a) => a.membershipId === gilMembership,
      )!;
      const tirar = await page.request.put(`${base}/team/members/${gilMembership}/individual-access`, {
        data: { expectedVersion: acessoGil.accessVersion, jobTitle: "Gerente da loja", professionalId: null, granted: ["VENDAS_CANCELAR", "VENDAS_VISUALIZAR"] },
      });
      expect(tirar.status(), await tirar.text()).toBe(200);
      await quem.selectOption({ label: "Gil Martins" });
      await cp.getByTestId("senha-do-autorizador").fill(SENHA_GIL);
      await cp.getByTestId("confirmar-correcao").click();
      await expect(cp.getByTestId("erro-correcao")).toContainText("Autorização não aceita");
      expect(await situacao(vendaB)).toEqual({ status: "ATIVA", cancel_approved_by_user_id: null });
      // Autoaprovação: Carla não está na lista, e pela API é recusada.
      const auto = await cp.request.post(`${base}/sales/${vendaB}/cancel`, {
        data: { reason: "Cliente desistiu", approval: { approverMembershipId: carla.id, password: SENHA_CARLA } },
      });
      expect(auto.status()).toBe(403);
      expect(((await auto.json()) as { code: string }).code).toBe("AUTORIZACAO_INVALIDA");
      // Execução permitida: o dono autoriza. Quem autoriza não ganha sessão.
      const sessoes = async (userId: string) => Number((await db.query("SELECT count(*)::int AS n FROM sessions WHERE user_id = $1", [userId])).rows[0].n);
      const sessoesDoDono = await sessoes(dono.user.id);
      await quem.selectOption({ label: "Dona Autoriza" });
      await cp.getByTestId("senha-do-autorizador").fill(SENHA_DONO);
      await cp.getByTestId("confirmar-correcao").click();
      await expect(cp.getByTestId("cancelamento")).toContainText("Autorizado por Dona Autoriza");
      expect(await situacao(vendaB)).toEqual({ status: "CANCELADA", cancel_approved_by_user_id: dono.user.id });
      expect(await sessoes(dono.user.id)).toBe(sessoesDoDono);
      expect(await sessoes(((await db.query("SELECT user_id FROM memberships WHERE id = $1", [gilMembership])).rows[0] as { user_id: string }).user_id)).toBe(0);
      await semRolagemHorizontal(cp, "3-cancelamento-autorizado");

      // ------------------------------- 4. reutilização
      // O mesmo pedido de novo (até com senha errada) devolve o gravado, sem efeito novo.
      const repetido = await cp.request.post(`${base}/sales/${vendaB}/cancel`, {
        data: { reason: "Cliente desistiu", approval: { approverMembershipId: donoMembership, password: "senha-errada-123" } },
      });
      expect(repetido.status(), await repetido.text()).toBe(200);
      expect(((await repetido.json()) as { created: boolean }).created).toBe(false);
      // Outra venda, sem autorização: recusada (a autorização não ficou valendo).
      const vendaC = await vender();
      const semAutorizacao = await cp.request.post(`${base}/sales/${vendaC}/cancel`, { data: { reason: "Cliente desistiu" } });
      expect(semAutorizacao.status()).toBe(403);
      // Estorno e cancelamento: autorizações separadas.
      const recebido = await page.request.post(`${base}/sales/${vendaC}/payments`, { data: { requestKey: chave(), method: "PIX", receivedOn: hoje() } });
      expect(recebido.status(), await recebido.text()).toBe(200);
      await cp.goto(`/conta/vendas/${vendaC}`);
      await expect(cp.getByTestId("cancelar-depende-de-estorno")).toBeVisible();
      await cp.getByTestId("estornar-recebimento-venda").click();
      await cp.getByTestId("motivo-correcao").fill("Pagamento duplicado");
      // Gil não autoriza estornos: só o dono aparece.
      await expect(cp.getByTestId("autorizador").locator("option")).toHaveText(["Escolha", "Dona Autoriza"]);
      await cp.getByTestId("autorizador").selectOption({ label: "Dona Autoriza" });
      await cp.getByTestId("senha-do-autorizador").fill(SENHA_DONO);
      await cp.getByTestId("confirmar-correcao").click();
      await expect(cp.getByTestId("recebimento-da-venda")).toContainText("Autorizado por Dona Autoriza");
      await cp.getByTestId("cancelar-venda").click();
      await expect(cp.getByTestId("senha-do-autorizador")).toHaveValue("");
      await expect(cp.getByTestId("confirmar-correcao")).toBeDisabled();
      await cp.getByRole("button", { name: "Voltar" }).click();
      expect((await situacao(vendaC)).status).toBe("ATIVA");

      // ------------------------------- 5. estorno de recebimento de atendimento
      const [unidade] = (await db.query("SELECT id FROM units WHERE tenant_id = $1", [tenantId])).rows;
      const profissional = id();
      await db.query(`INSERT INTO professionals (id, tenant_id, name, avatar_initials, avatar_color) VALUES ($1, $2, 'Ana Lima', 'AL', '#000000')`, [
        profissional,
        tenantId,
      ]);
      const cliente = id();
      await db.query(`INSERT INTO consumers (id, tenant_id, name, whatsapp, whatsapp_normalized) VALUES ($1, $2, 'Cliente Fictício', '11999990000', $3)`, [
        cliente,
        tenantId,
        `55${Date.now()}`.slice(0, 13),
      ]);
      const atendimento = id();
      const inicio = new Date(Date.now() - 2 * 3_600_000);
      await db.query(
        `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot, professional_id, start_at, end_at, status)
         VALUES ($1, $2, $3, $4, 'Cliente Fictício', '11999990000', $5, $6, $7, 'COMPLETED')`,
        [atendimento, tenantId, unidade.id, cliente, profissional, inicio, new Date(inicio.getTime() + 1_800_000)],
      );
      const pagamento = await page.request.post(`${base}/payments`, {
        data: { requestKey: chave(), appointmentId: atendimento, amountCents: 5000, method: "PIX", receivedOn: hoje() },
      });
      expect(pagamento.status(), await pagamento.text()).toBe(200);
      await cp.goto("/conta/recebimentos");
      await cp.getByTestId("estornar-recebimento").click();
      await cp.getByTestId("motivo-estorno").fill("Cobrança em duplicidade");
      await expect(cp.getByTestId("resumo-da-autorizacao")).toContainText("Estornar recebimento de atendimento");
      await cp.getByTestId("autorizador").selectOption({ label: "Dona Autoriza" });
      await cp.getByTestId("senha-do-autorizador").fill(SENHA_DONO);
      await semRolagemHorizontal(cp, "5-estorno-atendimento");
      await cp.getByTestId("confirmar-estorno").click();
      await expect(cp.getByTestId("recebimento-estorno")).toContainText("Autorizado por Dona Autoriza");

      // ------------------------------- 6. isolamento entre estabelecimentos
      const outro = await browser.newContext();
      try {
        const vizinha = await criarContaDeTeste(outro.request, {
          ownerName: "Dona Vizinha",
          businessName: `${marca} Vizinha`,
          email: `${marca}-vizinha@example.test`,
          password: SENHA_VIZINHA,
        });
        const [mVizinha] = (await db.query("SELECT id FROM memberships WHERE user_id = $1", [vizinha.user.id])).rows;
        const vendaD = await vender();
        const deFora = await cp.request.post(`${base}/sales/${vendaD}/cancel`, {
          data: { reason: "Cliente desistiu", approval: { approverMembershipId: mVizinha.id, password: SENHA_VIZINHA } },
        });
        expect(deFora.status()).toBe(403);
        expect(((await deFora.json()) as { code: string }).code).toBe("AUTORIZACAO_INVALIDA");
        const la = await cp.request.post(`${API_DE_TESTE}/tenants/${vizinha.tenant.id}/sales/${vendaD}/cancel`, {
          data: { reason: "Cliente desistiu", approval: { approverMembershipId: mVizinha.id, password: SENHA_VIZINHA } },
        });
        expect(la.status()).toBe(404);
        expect((await situacao(vendaD)).status).toBe("ATIVA");
      } finally {
        await outro.close();
      }
    } finally {
      await c.contexto.close();
    }
  } finally {
    if (estabelecimento) {
      await db.query(`UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = $1 AND role = 'GERENTE' AND status = 'ACTIVE'`, [estabelecimento]);
    }
    await db.end();
  }
});
