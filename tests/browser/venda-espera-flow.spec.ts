// VENDA EM ESPERA (docs/plans/pdv-balcao.md, seção 3.4), pela tela, contra o
// backend real e o PostgreSQL DESCARTÁVEL. Conta e dados fictícios.
//
// 1. Balcão: guardar limpa o carrinho; nada é vendido, baixado ou recebido.
// 2. Recarregar a página: a espera continua no servidor e aparece na lista.
// 3. Carrinho cheio: "Guardar atual e retomar"; o preço sugerido mudou desde a
//    espera e a linha avisa; a faixa diz o que mudou.
// 4. Atualizar a espera retomada (versão nova).
// 5. Outra tela muda a espera: a confirmação recusa (409), nada é gravado;
//    "Abrir a versão atual" e confirmar: uma venda, a espera some.
// 6. Resposta perdida ao guardar: a tela trava e "Guardar de novo" devolve a
//    MESMA espera (uma só no banco).
//    Se outra tela descartou ou concluiu a espera antes do reenvio (8b), ele
//    diz o que houve e não cria outra; "Guardar em nova espera" é outra ação.
// 7. Descartar pede confirmação e fica na auditoria.
// 8. Venda digitada guardada; retomada pela lista do Balcão abre na tela dela.
// 9. Celular: `?esperas=1` abre a vista Carrinho com a lista; sem rolagem
//    horizontal; Esvaziar não apaga a espera retomada.
//
// Permissões, isolamento entre estabelecimentos, concorrência no banco e
// caixa ativo ficam no db-e2e (backend/test/sale-drafts.db-e2e-spec.ts).
// Invocação própria (`npm run test:browser:venda-espera`): 1 cadastro.
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-espera-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");
const HORA = "\\d{2}:\\d{2}";

async function semRolagemHorizontal(page: Page, nome: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), nome).toBe(true);
}

test("Venda em espera: guardar, retomar, atualizar, conflito, confirmar, descartar e venda digitada, no computador e no celular", async ({ page }) => {
  test.setTimeout(300_000);
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  const marca = `esp-${id()}`;
  const db = await conectarBancoDeTeste();
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dona Fictícia da Espera",
      businessName: `${marca} Barbearia`,
      email: `${marca}-dono@example.test`,
      password: SENHA_DONO,
    });
    const tenantId = dono.tenant.id;
    for (const recurso of ["feat_estoque", "feat_vendas"]) {
      await db.query(
        `INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, $3, true)
         ON CONFLICT (tenant_id, feature_id) DO UPDATE SET enabled = true`,
        [id(), tenantId, recurso],
      );
    }
    const base = `${API_DE_TESTE}/tenants/${tenantId}`;
    const cat = await page.request.post(`${base}/stock/categories`, { data: { name: "Cabelo" } });
    expect(cat.status(), await cat.text()).toBe(200);
    const categoryId = ((await cat.json()) as { id: string }).id;
    const produtos = new Map<string, string>();
    for (const [name, preco] of [
      ["Pomada modeladora", 3500],
      ["Shampoo neutro", 2800],
      ["Cera capilar", 3100],
    ] as const) {
      const r = await page.request.post(`${base}/stock/products`, {
        data: { requestKey: chave(), name, description: null, internalCode: null, categoryId, subcategoryId: null, purpose: "VENDA", unit: "UN", minQuantityMilli: 0, initialQuantityMilli: 20_000, salePriceCents: preco },
      });
      expect(r.status(), await r.text()).toBe(200);
      produtos.set(name, ((await r.json()) as { product: { id: string } }).product.id);
    }
    const contar = async (sql: string) => Number((await db.query<{ n: string }>(sql, [tenantId])).rows[0].n);
    const esperas = () => contar("SELECT count(*)::text AS n FROM sale_drafts WHERE tenant_id = $1");
    const vendas = () => contar("SELECT count(*)::text AS n FROM sales WHERE tenant_id = $1");
    const movimentos = () => contar("SELECT count(*)::text AS n FROM stock_movements WHERE tenant_id = $1");
    const semEfeitoFinanceiro = async () => {
      expect(await contar("SELECT count(*)::text AS n FROM sale_payments WHERE tenant_id = $1")).toBe(0);
      expect(await contar("SELECT count(*)::text AS n FROM cash_movements WHERE tenant_id = $1")).toBe(0);
    };
    const espera = async (numero: number) =>
      (await db.query<{ id: string; version: number }>("SELECT id, version FROM sale_drafts WHERE tenant_id = $1 AND number = $2", [tenantId, numero])).rows[0];
    const movimentosIniciais = await movimentos();

    const linha = (nome: string) => page.getByTestId("linha-venda").filter({ hasText: nome });
    const adicionar = async (nome: string) => page.getByRole("button", { name: `Adicionar ${nome}`, exact: true }).click();
    const guardar = page.getByTestId("guardar-espera");
    const abrirLista = page.getByTestId("abrir-esperas");
    const item = (numero: number) => page.getByTestId("espera-item").filter({ hasText: new RegExp(`^Espera ${numero}\\b`) });
    const aviso = page.getByTestId("aviso-do-carrinho");
    const faixa = page.getByTestId("faixa-da-retomada");
    const confirmar = page.getByTestId("confirmar-venda");

    // ----------------------------------------------------------- 1. guardar
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/conta/balcao");
    await expect(guardar).toBeDisabled();
    await expect(abrirLista).toHaveText("Em espera (0)");
    await page.getByTestId("bloco-do-catalogo").filter({ hasText: "Cabelo" }).click();
    await adicionar("Pomada modeladora");
    await adicionar("Shampoo neutro");
    await linha("Pomada modeladora").getByTestId("quantidade-linha").fill("2");
    await expect(guardar).toHaveText("Guardar em espera");
    await guardar.click();
    await expect(aviso).toHaveText(new RegExp(`^Carrinho guardado como Espera 1 às ${HORA}\\. Nada foi vendido nem baixado\\.$`));
    await expect(page.getByTestId("carrinho-vazio")).toBeVisible();
    await expect(abrirLista).toHaveText("Em espera (1)");
    expect(await esperas()).toBe(1);
    expect(await vendas()).toBe(0);
    expect(await movimentos()).toBe(movimentosIniciais);
    await semEfeitoFinanceiro();

    // ----------------------------------------------- 2. depois de recarregar
    await page.reload();
    await expect(abrirLista).toHaveText("Em espera (1)");
    await abrirLista.click();
    await expect(abrirLista).toHaveAttribute("aria-expanded", "true");
    await expect(item(1)).toContainText(new RegExp(`Espera 1 guardada às ${HORA}`));
    await expect(item(1)).toContainText(/Sem cliente · 2 itens · R\$\s98,00/);
    await expect(page.getByTestId("lista-de-esperas").locator("..")).toContainText("Rascunho não é venda");
    await page.screenshot({ path: test.info().outputPath("espera-computador-lista.png") });

    // ---------------- 3. carrinho cheio: guardar atual e retomar; preço novo
    await db.query("UPDATE stock_products SET sale_price_cents = 3600 WHERE id = $1", [produtos.get("Pomada modeladora")]);
    await page.getByTestId("bloco-do-catalogo").filter({ hasText: "Cabelo" }).click();
    await adicionar("Cera capilar");
    await item(1).getByTestId("retomar-espera").click();
    const troca = page.getByRole("group", { name: "Trocar de espera" });
    await expect(troca).toContainText("O carrinho atual tem 1 item. Guardar o atual em espera e retomar a Espera 1?");
    await troca.getByTestId("guardar-e-retomar").click();
    await expect(aviso).toHaveText(new RegExp(`^Carrinho guardado como Espera 2 às ${HORA}`));
    await expect(faixa).toContainText(new RegExp(`^Retomada a Espera 1 \\(guardada às ${HORA}\\)\\. Confira disponibilidade e preços antes de confirmar\\.`));
    await expect(faixa).toContainText("1 produto mudou desde a espera");
    await expect(page.getByTestId("linha-venda")).toHaveCount(2);
    await expect(linha("Pomada modeladora").getByTestId("aviso-linha")).toHaveText(/O preço sugerido mudou de R\$\s35,00 para R\$\s36,00\./);
    await expect(linha("Pomada modeladora").getByTestId("quantidade-linha")).toHaveValue("2");
    await expect(guardar).toHaveText("Atualizar a Espera 1");
    expect(await esperas()).toBe(2);
    await page.screenshot({ path: test.info().outputPath("espera-computador-retomada.png") });

    // ------------------------------------------------------ 4. atualizar
    await linha("Shampoo neutro").getByTestId("quantidade-linha").fill("3");
    await guardar.click();
    await expect(aviso).toHaveText(new RegExp(`^Espera 1 atualizada às ${HORA}\\. Nada foi vendido nem baixado\\.$`));
    await expect(page.getByTestId("carrinho-vazio")).toBeVisible();
    expect((await espera(1)).version).toBe(2);
    expect(await esperas()).toBe(2);

    // --------------------- 5. outra tela muda a espera; abrir a versão atual
    await abrirLista.click();
    await item(1).getByTestId("retomar-espera").click();
    await expect(faixa).toContainText("Retomada a Espera 1");
    await expect(linha("Shampoo neutro").getByTestId("quantidade-linha")).toHaveValue("3");
    const outraTela = await page.request.put(`${base}/sales/drafts/${(await espera(1)).id}`, {
      data: {
        kind: "PRODUTOS",
        requestKey: chave(),
        expectedVersion: 2,
        consumerId: null,
        items: [{ productId: produtos.get("Pomada modeladora"), quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 3600, unitPriceCents: 3600 }],
      },
    });
    expect(outraTela.status(), await outraTela.text()).toBe(200);
    await confirmar.click();
    await expect(page.getByTestId("erro-venda")).toContainText("Esta espera foi alterada em outra tela. Abra a versão atual para continuar. Nada foi gravado.");
    expect(await vendas()).toBe(0);
    expect((await espera(1)).version).toBe(3);
    await page.getByTestId("abrir-versao-atual-venda").click();
    await expect(page.getByTestId("linha-venda")).toHaveCount(1);
    await expect(linha("Pomada modeladora").getByTestId("quantidade-linha")).toHaveValue("1");
    await expect(confirmar).toHaveText(/Confirmar venda · R\$\s36,00/);
    await confirmar.click();
    const concluida = page.getByTestId("venda-concluida");
    await expect(concluida.getByTestId("total-confirmado")).toHaveText(/R\$\s36,00/);
    expect(await vendas()).toBe(1);
    expect(await espera(1)).toBeUndefined();
    expect(await esperas()).toBe(1);
    expect(await movimentos()).toBe(movimentosIniciais + 1);
    await concluida.getByTestId("nova-venda").click();
    await expect(abrirLista).toHaveText("Em espera (1)");

    // ---------------- 6. resposta perdida ao guardar: a mesma espera
    // "Nova venda" não mexe no catálogo: ele continua dentro de Cabelo.
    await expect(page.getByTestId("bloco-do-catalogo").filter({ hasText: "Cabelo" })).toHaveCount(0);
    await adicionar("Cera capilar");
    let perdeu = false;
    await page.route(`**/tenants/${tenantId}/sales/drafts`, async (route) => {
      if (route.request().method() !== "POST" || perdeu) return route.continue();
      perdeu = true;
      await route.fetch();
      await route.abort("failed");
    });
    await guardar.click();
    await expect(page.getByTestId("espera-incerta")).toBeVisible();
    await expect(guardar).toHaveText("Guardar de novo");
    await expect(linha("Cera capilar").getByTestId("quantidade-linha")).toBeDisabled();
    await expect(confirmar).toBeDisabled();
    expect(await esperas()).toBe(2);
    await guardar.click();
    await expect(aviso).toHaveText(new RegExp(`^Carrinho guardado como Espera 3 às ${HORA}`));
    expect(await esperas()).toBe(2);
    await page.unroute(`**/tenants/${tenantId}/sales/drafts`);

    // ------------------------------------------------------- 7. descartar
    await abrirLista.click();
    await item(2).getByTestId("descartar-espera").click();
    await expect(item(2)).toContainText("Descartar a Espera 2? Ela some da lista para todos.");
    await item(2).getByTestId("confirmar-descartar-espera").click();
    await expect(page.getByTestId("aviso-esperas")).toHaveText("Espera 2 descartada.");
    await expect(item(2)).toHaveCount(0);
    expect(await esperas()).toBe(1);
    expect(await contar("SELECT count(*)::text AS n FROM audit_logs WHERE tenant_id = $1 AND action = 'SALE_DRAFT_DISCARDED'")).toBe(1);

    // ------------- 8. venda digitada guardada, retomada pela lista do Balcão
    await page.goto("/conta/venda-digitada");
    await page.getByTestId("valor-digitado").fill("45,90");
    await page.getByTestId("descricao-digitada").fill("Taxa de entrega");
    await guardar.click();
    await expect(page.getByTestId("aviso-da-venda-digitada")).toHaveText(new RegExp(`^Venda digitada guardada como Espera 4 às ${HORA}`));
    await expect(page.getByTestId("valor-digitado")).toHaveValue("");
    await page.goto("/conta/balcao");
    await abrirLista.click();
    await expect(item(4)).toContainText(/Sem cliente · Venda digitada · Taxa de entrega · R\$\s45,90/);
    await item(4).getByTestId("retomar-espera").click();
    await expect(page).toHaveURL(/\/conta\/venda-digitada$/);
    await expect(page.getByTestId("valor-digitado")).toHaveValue("45,90");
    await expect(page.getByTestId("descricao-digitada")).toHaveValue("Taxa de entrega");
    await expect(faixa).toContainText("Retomada a Espera 4");
    await page.getByTestId("confirmar-venda-digitada").click();
    await expect(page.getByTestId("venda-concluida")).toBeVisible();
    expect(await contar("SELECT count(*)::text AS n FROM sales WHERE tenant_id = $1 AND kind = 'DIGITADA'")).toBe(1);
    expect(await esperas()).toBe(1);
    expect(await movimentos()).toBe(movimentosIniciais + 1);

    // ---- 8b. resposta perdida, espera encerrada em outra tela e reenvio
    const perderResposta = async () => {
      let perdida = false;
      await page.route(`**/tenants/${tenantId}/sales/drafts`, async (route) => {
        if (route.request().method() !== "POST" || perdida) return route.continue();
        perdida = true;
        await route.fetch();
        await route.abort("failed");
      });
      await guardar.click();
      await expect(guardar).toHaveText("Guardar de novo");
      await page.unroute(`**/tenants/${tenantId}/sales/drafts`);
    };
    const recusa = page.getByTestId("erro-espera");
    await page.goto("/conta/balcao");
    await page.getByTestId("bloco-do-catalogo").filter({ hasText: "Cabelo" }).click();
    await adicionar("Shampoo neutro");
    await perderResposta();
    const perdida = await espera(5);
    const descarte = await page.request.post(`${base}/sales/drafts/${perdida.id}/discard`, { data: { expectedVersion: 1 } });
    expect(descarte.status(), await descarte.text()).toBe(200);
    expect(await esperas()).toBe(1);
    await guardar.click();
    await expect(recusa).toContainText("A Espera 5 já tinha sido guardada e depois foi descartada, em outra tela. Nada foi guardado de novo: o conteúdo continua nesta tela.");
    await expect(guardar).toBeDisabled();
    await expect(linha("Shampoo neutro")).toBeVisible();
    expect(await esperas()).toBe(1);
    await page.screenshot({ path: test.info().outputPath("espera-computador-encerrada.png") });
    // Outra espera só pelo botão próprio.
    await page.getByTestId("guardar-nova-espera").click();
    await expect(aviso).toHaveText(new RegExp(`^Carrinho guardado como Espera 6 às ${HORA}`));
    await expect(recusa).toHaveCount(0);
    expect(await esperas()).toBe(2);
    // Concluída em outra tela: o reenvio diz que virou venda; esvaziar limpa o aviso.
    await adicionar("Shampoo neutro");
    await perderResposta();
    const vendasAntes = await vendas();
    const conclusao = await page.request.post(`${base}/sales`, {
      data: {
        requestKey: chave(),
        consumerId: null,
        items: [{ productId: produtos.get("Shampoo neutro"), quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2800, unitPriceCents: 2800 }],
        draft: { id: (await espera(7)).id, version: 1 },
      },
    });
    expect(conclusao.status(), await conclusao.text()).toBe(200);
    await guardar.click();
    await expect(recusa).toContainText("A Espera 7 já tinha sido guardada e depois foi concluída em venda");
    expect(await esperas()).toBe(2);
    expect(await vendas()).toBe(vendasAntes + 1);
    await page.getByTestId("esvaziar").click();
    await page.getByTestId("confirmar-esvaziar").click();
    await expect(recusa).toHaveCount(0);
    await abrirLista.click();
    await item(6).getByTestId("descartar-espera").click();
    await item(6).getByTestId("confirmar-descartar-espera").click();
    await expect(item(6)).toHaveCount(0);

    // ------------------------------------------------------- 9. celular
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/conta/balcao?esperas=1");
    await expect(page.getByTestId("vista-carrinho")).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/\/conta\/balcao$/);
    await expect(item(3)).toBeVisible();
    await semRolagemHorizontal(page, "lista no celular");
    await page.screenshot({ path: test.info().outputPath("espera-celular-lista.png") });
    await item(3).getByTestId("retomar-espera").click();
    await expect(linha("Cera capilar")).toBeVisible();
    await expect(guardar).toHaveText("Atualizar a Espera 3");
    await semRolagemHorizontal(page, "carrinho retomado no celular");
    await page.screenshot({ path: test.info().outputPath("espera-celular-retomada.png"), fullPage: true });
    await page.getByTestId("esvaziar").click();
    await page.getByTestId("confirmar-esvaziar").click();
    await expect(page.getByTestId("carrinho-vazio")).toBeVisible();
    await expect(abrirLista).toHaveText("Em espera (1)");
    expect(await esperas()).toBe(1);

    await semEfeitoFinanceiro();
    expect(erros).toEqual([]);
  } finally {
    await db.end();
  }
});
