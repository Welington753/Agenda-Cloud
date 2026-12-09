// DISPONÍVEL NO PDV (docs/plans/pdv-balcao.md, seção 3.2), pela tela, contra o
// backend real e o PostgreSQL DESCARTÁVEL. Conta e dados fictícios.
//
// 0. Só com produto sem preço, o Balcão vazio e a busca dizem o que falta; o
//    cadastro explica o campo e, com o preço salvo, o produto aparece.
// 1. Estoque: "Retirar do PDV" no menu do produto; a etiqueta "Fora do PDV"
//    aparece e o produto continua ativo, com o saldo.
// 2. Balcão: o produto some da categoria, da contagem e da busca; a categoria
//    que só tinha ele some.
// 3. Retirado em outra tela com o produto no carrinho: a confirmação recusa,
//    só a linha dele é marcada, os demais ficam; sem ele, a venda sai.
// 4. Retirado com a venda em espera: a retomada avisa na linha; a confirmação
//    recusa e a espera continua; sem o item, a venda sai e a espera some.
// 5. Recolocar (no celular): a etiqueta sai e o produto volta ao Balcão.
//
// Permissões, isolamento, concorrência e vendas antigas ficam no db-e2e
// (backend/test/pdv-disponivel.db-e2e-spec.ts).
// Invocação própria (`npm run test:browser:pdv-disponivel`): 1 cadastro.
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-pdv-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");

test("Disponível no PDV: retirar no Estoque, Balcão, carrinho, espera e recolocar, no computador e no celular", async ({ page }) => {
  test.setTimeout(180_000);
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  const marca = `pdv-${id()}`;
  const db = await conectarBancoDeTeste();
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dona Fictícia do PDV",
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
    const categoria = async (name: string) => {
      const r = await page.request.post(`${base}/stock/categories`, { data: { name } });
      expect(r.status(), await r.text()).toBe(200);
      return ((await r.json()) as { id: string }).id;
    };

    // ------------------------- 0. produto com saldo e sem preço de venda
    const semPreco = await page.request.post(`${base}/stock/products`, {
      data: { requestKey: chave(), name: "Toalha de rosto", description: null, internalCode: null, categoryId: await categoria("Acessórios"), subcategoryId: null, purpose: "AMBOS", unit: "UN", minQuantityMilli: 0, initialQuantityMilli: 5_000, salePriceCents: null },
    });
    expect(semPreco.status(), await semPreco.text()).toBe(200);
    const vazio = page.getByTestId("catalogo-vazio");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/conta/balcao");
    await expect(vazio).toContainText("preço de venda cadastrado e disponíveis no PDV");
    await page.getByTestId("busca-do-balcao").fill("toalha");
    await expect(vazio).toContainText("Nenhum produto com “toalha”. Produto sem preço de venda ou retirado do PDV fica só no Estoque.");
    await page.goto("/conta/estoque/produtos");
    await page.getByRole("button", { name: "Ações de Toalha de rosto" }).click();
    await page.getByRole("menuitem", { name: "Editar", exact: true }).click();
    await expect(page.getByText("Preço por UN. Sem preço, o produto fica só no Estoque e não aparece no Balcão.")).toBeVisible();
    await page.locator("#produto-preco").fill("15,00");
    await page.getByRole("button", { name: "Salvar alterações" }).click();
    await expect(page.locator("#produto-preco")).toHaveCount(0);
    await page.goto("/conta/balcao");
    await page.getByTestId("bloco-do-catalogo").filter({ hasText: "Acessórios" }).click();
    await expect(page.getByRole("button", { name: "Adicionar Toalha de rosto", exact: true })).toBeVisible();

    const cabelo = await categoria("Cabelo");
    const barba = await categoria("Barba");
    const produtos = new Map<string, string>();
    for (const [name, categoryId] of [
      ["Pomada modeladora", cabelo],
      ["Shampoo neutro", cabelo],
      ["Cera capilar", cabelo],
      ["Balm para barba", barba],
    ] as const) {
      const r = await page.request.post(`${base}/stock/products`, {
        data: { requestKey: chave(), name, description: null, internalCode: null, categoryId, subcategoryId: null, purpose: "VENDA", unit: "UN", minQuantityMilli: 0, initialQuantityMilli: 20_000, salePriceCents: 3000 },
      });
      expect(r.status(), await r.text()).toBe(200);
      produtos.set(name, ((await r.json()) as { product: { id: string } }).product.id);
    }
    const contar = async (sql: string) => Number((await db.query<{ n: string }>(sql, [tenantId])).rows[0].n);
    const vendas = () => contar("SELECT count(*)::text AS n FROM sales WHERE tenant_id = $1");
    const esperas = () => contar("SELECT count(*)::text AS n FROM sale_drafts WHERE tenant_id = $1");
    /** "Outra tela": a mesma rota que o menu do Estoque chama. */
    const emOutraTela = async (nome: string, acao: "pause" | "resume") => {
      const r = await page.request.post(`${base}/stock/products/${produtos.get(nome)}/pdv/${acao}`);
      expect(r.status(), await r.text()).toBe(200);
    };
    const noEstoque = (nome: string) => page.getByTestId(`produto-${produtos.get(nome)}`);
    const peloMenu = async (nome: string, acao: string) => {
      await noEstoque(nome).getByRole("button", { name: `Ações de ${nome}` }).click();
      await page.getByRole("menuitem", { name: acao, exact: true }).click();
    };
    const bloco = (nome: string) => page.getByTestId("bloco-do-catalogo").filter({ hasText: nome });
    const adicionar = (nome: string) => page.getByRole("button", { name: `Adicionar ${nome}`, exact: true });
    const linha = (nome: string) => page.getByTestId("linha-venda").filter({ hasText: nome });
    const confirmar = page.getByTestId("confirmar-venda");
    const semRolagemHorizontal = async (nome: string) =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), nome).toBe(true);

    // -------------------------------------------------- 1. retirar no Estoque
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/conta/estoque/produtos");
    await expect(noEstoque("Balm para barba")).toBeVisible();
    await expect(page.getByTestId("fora-do-pdv")).toHaveCount(0);
    await peloMenu("Balm para barba", "Retirar do PDV");
    await expect(page.getByText("Produto retirado do PDV. Ele continua no Estoque.")).toBeVisible();
    await expect(noEstoque("Balm para barba").getByTestId("fora-do-pdv")).toHaveText("Fora do PDV");
    await expect(noEstoque("Balm para barba").getByTestId("saldo")).toHaveText(/^20/);
    await peloMenu("Shampoo neutro", "Retirar do PDV");
    await expect(noEstoque("Shampoo neutro").getByTestId("fora-do-pdv")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("pdv-estoque-computador.png") });

    // --------------------------------------------------------- 2. no Balcão
    await page.goto("/conta/balcao");
    await expect(bloco("Cabelo")).toContainText("2");
    await expect(bloco("Barba")).toHaveCount(0);
    await bloco("Cabelo").click();
    await expect(adicionar("Pomada modeladora")).toBeVisible();
    await expect(adicionar("Shampoo neutro")).toHaveCount(0);

    // ------------------------- 3. retirado com o produto no carrinho
    await adicionar("Pomada modeladora").click();
    await adicionar("Cera capilar").click();
    await linha("Pomada modeladora").getByTestId("quantidade-linha").fill("2");
    await emOutraTela("Cera capilar", "pause");
    await confirmar.click();
    await expect(page.getByTestId("erro-venda")).toContainText('"Cera capilar" foi retirado do PDV no Estoque. Tire-o da venda ou recoloque-o no PDV. Nada foi gravado.');
    await expect(linha("Cera capilar").getByTestId("aviso-linha")).toHaveText("Retirado do PDV no Estoque. Tire este produto da venda; os outros continuam no carrinho.");
    await expect(linha("Pomada modeladora").getByTestId("aviso-linha")).toHaveCount(0);
    await expect(linha("Pomada modeladora").getByTestId("quantidade-linha")).toHaveValue("2");
    expect(await vendas()).toBe(0);
    await page.screenshot({ path: test.info().outputPath("pdv-balcao-recusa.png") });
    await linha("Cera capilar").getByRole("button", { name: /^(Remover|Tirar)/ }).click();
    await expect(page.getByTestId("linha-venda")).toHaveCount(1);
    await confirmar.click();
    await expect(page.getByTestId("total-confirmado")).toHaveText(/R\$\s60,00/);
    expect(await vendas()).toBe(1);

    // ------------------------------------ 4. retirado com a venda em espera
    await emOutraTela("Cera capilar", "resume");
    await page.goto("/conta/balcao");
    await bloco("Cabelo").click();
    await adicionar("Pomada modeladora").click();
    await adicionar("Cera capilar").click();
    await page.getByTestId("guardar-espera").click();
    await expect(page.getByTestId("carrinho-vazio")).toBeVisible();
    await emOutraTela("Cera capilar", "pause");
    await page.getByTestId("abrir-esperas").click();
    await page.getByTestId("retomar-espera").click();
    await expect(page.getByTestId("faixa-da-retomada")).toContainText("1 produto mudou desde a espera");
    await expect(linha("Cera capilar").getByTestId("aviso-linha")).toHaveText("Retirado do PDV no Estoque: tire da venda para confirmar os outros itens.");
    await confirmar.click();
    await expect(page.getByTestId("erro-venda")).toContainText('"Cera capilar" foi retirado do PDV no Estoque.');
    await expect(page.getByTestId("linha-venda")).toHaveCount(2);
    expect(await vendas()).toBe(1);
    expect(await esperas()).toBe(1);
    await linha("Cera capilar").getByRole("button", { name: /^(Remover|Tirar)/ }).click();
    await confirmar.click();
    await expect(page.getByTestId("total-confirmado")).toHaveText(/R\$\s30,00/);
    expect(await vendas()).toBe(2);
    expect(await esperas()).toBe(0);

    // ------------------------------------------- 5. recolocar, no celular
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/conta/estoque/produtos");
    await expect(noEstoque("Balm para barba").getByTestId("fora-do-pdv")).toBeVisible();
    await semRolagemHorizontal("produtos no celular");
    await page.screenshot({ path: test.info().outputPath("pdv-estoque-celular.png"), fullPage: true });
    await peloMenu("Balm para barba", "Recolocar no PDV");
    await expect(page.getByText("Produto de volta ao PDV.")).toBeVisible();
    await expect(noEstoque("Balm para barba").getByTestId("fora-do-pdv")).toHaveCount(0);
    await page.goto("/conta/balcao");
    await bloco("Barba").click();
    await expect(adicionar("Balm para barba")).toBeVisible();

    expect(erros).toEqual([]);
  } finally {
    await db.end();
  }
});
