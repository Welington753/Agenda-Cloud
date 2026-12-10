// CAIXA OBRIGATÓRIO PARA RECEBER PELO PDV, pela tela, contra o backend real e o
// PostgreSQL DESCARTÁVEL (docs/plans/caixa-obrigatorio-no-pdv.md, seções 3 e
// 6). Contas e dados fictícios.
//
// A chave da transição (`pdv_cash_requirement`) é global: este teste a liga
// e a deixa DESLIGADA no fim, também quando falha, e desativa o controle de
// caixa do estabelecimento criado aqui.
//
// 1. Chave ligada, controle desligado: o dono registra; em A receber, o
//    recebimento é recusado com a explicação de ativar o controle, diferente
//    de "abra o seu caixa". Nada é gravado.
// 2. Na criação de um acesso, receber e estornar venda aparecem bloqueados,
//    com o motivo, sem sumir.
// 3. Configurações > Caixa explica o PDV; o dono ativa; com o controle ativo,
//    não há botão de desativar, e a chamada direta é recusada.
// 4. Com o próprio caixa aberto, o dono recebe.
//
// Invocação própria (`npm run test:browser:caixa-obrigatorio-no-pdv`): 1 cadastro.
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-pdv-caixa-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");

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

test("caixa obrigatório no PDV: recusa explicada, matriz bloqueada e controle que não desliga", async ({ page }) => {
  test.setTimeout(180_000);
  const marca = `pdv-${id()}`;
  const db = await conectarBancoDeTeste();
  let tenantId: string | undefined;
  try {
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Marta Prado",
      businessName: `${marca} Barbearia`,
      email: `${marca}-dono@example.test`,
      password: SENHA_DONO,
    });
    tenantId = dono.tenant.id;
    for (const recurso of ["feat_estoque", "feat_vendas"]) {
      await db.query(
        `INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, $3, true)
         ON CONFLICT (tenant_id, feature_id) DO UPDATE SET enabled = true`,
        [id(), tenantId, recurso],
      );
    }
    const base = `${API_DE_TESTE}/tenants/${tenantId}`;
    const categoria = await page.request.post(`${base}/stock/categories`, { data: { name: "Cabelo" } });
    expect(categoria.status(), await categoria.text()).toBe(200);
    const pomada = await page.request.post(`${base}/stock/products`, {
      data: {
        requestKey: chave(),
        name: "Pomada modeladora",
        description: null,
        internalCode: null,
        categoryId: ((await categoria.json()) as { id: string }).id,
        purpose: "VENDA",
        unit: "UN",
        minQuantityMilli: 0,
        initialQuantityMilli: 20_000,
        salePriceCents: 2500,
      },
    });
    expect(pomada.status(), await pomada.text()).toBe(200);
    const productId = ((await pomada.json()) as { product: { id: string } }).product.id;
    const venda = await page.request.post(`${base}/sales`, {
      data: {
        requestKey: chave(),
        consumerId: null,
        items: [{ productId, quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2500, unitPriceCents: 2500 }],
      },
    });
    expect(venda.status(), await venda.text()).toBe(200);
    const saleId = ((await venda.json()) as { sale: { id: string } }).sale.id;
    const recebimentos = async () =>
      Number((await db.query(`SELECT count(*)::int AS n FROM sale_payments WHERE sale_id = $1`, [saleId])).rows[0].n);

    await db.query(`UPDATE pdv_cash_requirement SET enabled_at = now(), change_note = 'teste de navegador' WHERE id`);

    // ------------------------- 1. controle desligado: recusa explicada em A receber
    await page.goto("/conta/a-receber");
    const linha = page.getByTestId("venda-a-receber").first();
    await linha.getByTestId("receber-da-lista").click();
    await page.getByTestId("confirmar-recebimento-venda").click();
    const erro = page.getByTestId("erro-receber-venda");
    await expect(erro).toContainText("o controle de caixa precisa estar ativo");
    await expect(erro).toContainText("Configurações > Caixa");
    await expect(erro).not.toContainText("Seu caixa não está aberto");
    expect(await recebimentos()).toBe(0);
    await semRolagemHorizontal(page, "1-a-receber-sem-controle");
    await page.getByRole("button", { name: "Agora não" }).click();

    // ------------------------- 2. matriz: receber e estornar bloqueados, com o motivo
    await page.goto("/conta/configuracoes/equipe");
    await page.getByRole("main").getByRole("button", { name: "Criar acesso", exact: true }).click();
    const form = page.getByTestId("criar-acesso-individual");
    const receber = form.getByTestId("individual-VENDAS_RECEBER");
    await expect(receber.getByRole("checkbox")).toBeDisabled();
    await expect(receber).toContainText("Exige o controle de caixa ativo");
    await expect(form.getByTestId("individual-VENDAS_RECEBER_OUTRAS").getByRole("checkbox")).toBeDisabled();
    await expect(form.getByTestId("nivel-VENDAS_ESTORNAR_RECEBIMENTO-PERMITIDA")).toBeDisabled();
    await expect(form.getByTestId("individual-VENDAS_ESTORNAR_RECEBIMENTO")).toContainText("Exige o controle de caixa ativo");
    await expect(form.getByTestId("individual-VENDAS_REGISTRAR").getByRole("checkbox")).toBeEnabled();
    await semRolagemHorizontal(page, "2-matriz-bloqueada");

    // ------------------------- 3. Configurações > Caixa: explica, ativa e não desliga
    await page.goto("/conta/configuracoes/caixa");
    await expect(page.getByTestId("estado-do-controle")).toContainText("Com o PDV contratado, receber e estornar vendas exigem o controle de caixa ativo");
    await page.getByTestId("confirmar-ativacao").click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(page.getByTestId("estado-do-controle")).toContainText("Ativo desde");
    await expect(page.getByTestId("controle-obrigatorio")).toHaveText("Com o PDV contratado, o controle de caixa não pode ser desligado.");
    await expect(page.getByRole("button", { name: /Desativar/ })).toHaveCount(0);
    await semRolagemHorizontal(page, "3-controle-obrigatorio");
    expect((await page.request.post(`${API_DE_TESTE}/platform/reauth`, { data: { password: SENHA_DONO } })).status()).toBe(204);
    const direta = await page.request.post(`${base}/cash-control/deactivate`, { data: {} });
    expect(direta.status()).toBe(409);
    expect(((await direta.json()) as { code: string }).code).toBe("CONTROLE_DE_CAIXA_OBRIGATORIO");

    // ------------------------- 4. com o próprio caixa aberto, o dono recebe
    const abertura = await page.request.post(`${base}/cash-sessions`, { data: { requestKey: chave(), openingCents: 0 } });
    expect(abertura.status(), await abertura.text()).toBe(200);
    await page.goto("/conta/a-receber");
    await page.getByTestId("venda-a-receber").first().getByTestId("receber-da-lista").click();
    await page.getByTestId("confirmar-recebimento-venda").click();
    await expect(page.getByTestId("venda-recebida")).toContainText(/Recebimento de R\$\s25,00 registrado\./);
    expect(await recebimentos()).toBe(1);
    const previa = await page.request.get(`${base}/cash-sessions/current/closing`);
    const { version, summary } = (await previa.json()) as { version: string; summary: { expectedCashCents: number } };
    const fechamento = await page.request.post(`${base}/cash-sessions/current/close`, {
      data: { requestKey: chave(), expectedVersion: version, countedCents: summary.expectedCashCents, withoutCount: false, note: null },
    });
    expect(fechamento.status(), await fechamento.text()).toBe(200);
  } finally {
    // A chave volta a desligar e o controle deste estabelecimento é desativado
    // direto no banco (o caixa aberto aqui é fechado antes), para os outros specs.
    await db.query(`UPDATE pdv_cash_requirement SET enabled_at = NULL, change_note = NULL WHERE id`);
    if (tenantId) {
      const abertos = await db.query(`SELECT id FROM cash_sessions WHERE tenant_id = $1 AND closed_at IS NULL`, [tenantId]);
      if (abertos.rowCount === 0) {
        await db.query(
          `UPDATE tenants SET cash_control_enabled_at = NULL, cash_control_enabled_by_user_id = NULL, cash_control_request_key = NULL WHERE id = $1`,
          [tenantId],
        );
      }
    }
    await db.end();
  }
});
