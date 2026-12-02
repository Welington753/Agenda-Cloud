// BALCÃO no formato do protótipo (docs/plans/pdv-balcao.md, seção 9), pela
// tela, contra o backend real e o PostgreSQL DESCARTÁVEL. Conta e dados
// fictícios: quatro categorias, subcategorias, produto sem subcategoria e
// produto sem preço sugerido.
//
// 1. Computador: categorias em ordem alfabética, subcategorias, "Sem
//    subcategoria", voltar e trilha sem perder o carrinho; busca em todas as
//    categorias com o caminho do produto.
// 2. Carrinho cheio (15 itens): a página não rola; carrinho e catálogo rolam
//    cada um por dentro; cliente, total e confirmação ficam na tela. Subtotal
//    parcial com produto sem preço. Foco, cursor e rolagem ficam onde estavam
//    ao mudar quantidade e preço.
// 3. Celular: vistas Catálogo e Carrinho, resumo acima da barra de áreas,
//    controles alcançáveis; a vista Catálogo volta onde estava.
// 4. Confirma: uma venda com os 15 itens, estoque baixado; recebimento à
//    parte continua disponível.
//
// Invocação própria (`npm run test:browser:balcao`): 1 cadastro.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-balcao-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");
const reais = (texto: string) => new RegExp(`R\\$\\s${texto.replace(".", "\\.")}`);

async function semRolagemHorizontal(page: Page, nome: string) {
  for (const width of [1280, 390, 360]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${nome} ${width}`).toBe(true);
  }
}

/** O alvo recebe o toque: nada por cima dele (cabeçalho, barra de áreas,
 * resumo do carrinho). */
async function livre(alvo: Locator): Promise<boolean> {
  await alvo.evaluate((el) => el.scrollIntoView({ block: "center" }));
  return alvo.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!topo && (topo === el || el.contains(topo));
  });
}

test("Balcão: categorias, carrinho cheio com rolagens independentes, foco preservado e vistas do celular", async ({ page }) => {
  test.setTimeout(240_000);
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  const marca = `bal-${id()}`;
  const db = await conectarBancoDeTeste();
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dona Fictícia do Balcão",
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
    const subcategoria = async (categoryId: string, name: string) => {
      const r = await page.request.post(`${base}/stock/categories/${categoryId}/subcategories`, { data: { name } });
      expect(r.status(), await r.text()).toBe(200);
      return ((await r.json()) as { subcategories: { id: string; name: string }[] }).subcategories.find((s) => s.name === name)!.id;
    };
    const produtos = new Map<string, string>();
    const produto = async (name: string, categoryId: string, subcategoryId: string | null, preco: number | null) => {
      const r = await page.request.post(`${base}/stock/products`, {
        data: {
          requestKey: chave(),
          name,
          description: null,
          internalCode: null,
          categoryId,
          subcategoryId,
          purpose: "VENDA",
          unit: "UN",
          minQuantityMilli: 0,
          initialQuantityMilli: 50_000,
          salePriceCents: preco,
        },
      });
      expect(r.status(), await r.text()).toBe(200);
      produtos.set(name, ((await r.json()) as { product: { id: string } }).product.id);
    };
    const cabelo = await categoria("Cabelo");
    const shampoos = await subcategoria(cabelo, "Shampoos");
    const pomadas = await subcategoria(cabelo, "Pomadas");
    const barba = await categoria("Barba");
    const oleos = await subcategoria(barba, "Óleos");
    const bebidas = await categoria("Bebidas");
    const acessorios = await categoria("Acessórios");
    for (const [nome, sub, preco] of [
      ["Shampoo anticaspa 300 ml", shampoos, 3200],
      ["Shampoo neutro 500 ml", shampoos, 2800],
      ["Shampoo infantil de camomila com extrato natural e sem lágrimas", shampoos, 2600],
      ["Pomada modeladora efeito matte", pomadas, 3500],
      ["Pomada brilho forte", pomadas, 3000],
      ["Pomada à base d'água", pomadas, 2900],
      ["Pente de madeira", null, 1500],
      ["Escova de cabelo raquete", null, 2200],
    ] as const) {
      await produto(nome, cabelo, sub, preco);
    }
    await produto("Óleo para barba amadeirado", barba, oleos, 4200);
    await produto("Óleo para barba cítrico", barba, oleos, 4200);
    for (const [nome, preco] of [
      ["Água mineral sem gás 500 ml", 400],
      ["Refrigerante lata 350 ml", 600],
      ["Café expresso", 500],
      ["Chá gelado de limão", 700],
    ] as const) {
      await produto(nome, bebidas, null, preco);
    }
    await produto("Navalha descartável (caixa)", acessorios, null, 1800);
    await produto("Toalha de rosto", acessorios, null, null);

    // ------------------------------------------- 1. navegação no catálogo
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/conta/balcao");
    const blocos = page.getByTestId("bloco-do-catalogo");
    const bloco = (nome: string) => blocos.filter({ hasText: nome }).first();
    await expect(blocos).toHaveCount(4);
    await expect(blocos.getByTestId("nome-do-bloco")).toHaveText(["Acessórios", "Barba", "Bebidas", "Cabelo"]);
    await expect(bloco("Cabelo")).toContainText("Pomadas · Shampoos");
    await expect(bloco("Cabelo")).toContainText("8 produtos");
    await bloco("Cabelo").click();
    await expect(blocos.getByTestId("nome-do-bloco")).toHaveText(["Pomadas", "Shampoos", "Sem subcategoria", "Todos de Cabelo"]);
    await bloco("Shampoos").click();
    const catalogo = page.getByTestId("catalogo");
    await expect(catalogo.getByTestId("produto-venda")).toHaveCount(3);
    const adicionar = (nome: string) => page.getByRole("button", { name: `Adicionar ${nome}`, exact: true });
    await adicionar("Shampoo anticaspa 300 ml").click();
    await adicionar("Shampoo neutro 500 ml").click();
    await page.getByRole("button", { name: /^Adicionar mais Shampoo anticaspa 300 ml/ }).click();
    const linha = (nome: string) => page.getByTestId("linha-venda").filter({ hasText: nome });
    await expect(linha("Shampoo anticaspa 300 ml").getByTestId("quantidade-linha")).toHaveValue("2");
    // Nome comprido continua legível (até três linhas no catálogo).
    await expect(catalogo.getByTestId("produto-venda").filter({ hasText: "Shampoo infantil" })).toContainText("sem lágrimas");
    await page.getByTestId("voltar-catalogo").click();
    await expect(bloco("Shampoos")).toContainText("2 no carrinho");
    await bloco("Sem subcategoria").click();
    await expect(catalogo.getByTestId("produto-venda")).toHaveCount(2);
    await adicionar("Pente de madeira").click();
    await adicionar("Escova de cabelo raquete").click();
    await page.getByRole("navigation", { name: "Caminho no catálogo" }).getByRole("button", { name: "Categorias" }).click();
    await expect(bloco("Cabelo")).toContainText("4 no carrinho");
    await expect(page.getByTestId("linha-venda")).toHaveCount(4);

    // Busca em todas as categorias, com o caminho; limpar volta onde estava.
    // Sem diferenciar maiúsculas nem acentos, feita pela API (os produtos de
    // Barba nem foram carregados ainda), igual em qualquer locale do banco.
    const busca = page.getByTestId("busca-do-balcao");
    for (const termo of ["óleo", "Óleo", "OLEO", "oleo"]) {
      const resposta = page.waitForResponse((r) => r.url().includes("/sales/catalog?") && new URL(r.url()).searchParams.get("q") === termo);
      await busca.fill(termo);
      expect((await resposta).status()).toBe(200);
      await expect(catalogo.getByTestId("produto-venda")).toHaveCount(2);
      await expect(catalogo.getByTestId("produto-venda").first()).toContainText("Barba › Óleos");
    }
    await adicionar("Óleo para barba amadeirado").click();
    await adicionar("Óleo para barba cítrico").click();
    // Termo sem acento acha produto acentuado sem subcategoria.
    await busca.fill("CAFE");
    await expect(catalogo.getByTestId("produto-venda")).toHaveCount(1);
    await expect(catalogo.getByTestId("produto-venda")).toContainText("Café expresso");
    await expect(catalogo.getByTestId("produto-venda")).toContainText("Bebidas");
    // Buscar não mexe no carrinho.
    await expect(page.getByTestId("linha-venda")).toHaveCount(6);
    await page.getByRole("button", { name: "Limpar busca" }).click();
    await expect(blocos).toHaveCount(4);
    await expect(page.getByTestId("linha-venda")).toHaveCount(6);

    await bloco("Bebidas").click();
    for (const nome of ["Água mineral sem gás 500 ml", "Refrigerante lata 350 ml", "Café expresso", "Chá gelado de limão"]) await adicionar(nome).click();
    await page.getByTestId("voltar-catalogo").click();
    await bloco("Acessórios").click();
    await adicionar("Navalha descartável (caixa)").click();
    await adicionar("Toalha de rosto").click();
    // Sem preço: subtotal parcial e confirmação bloqueada.
    await expect(page.getByTestId("rotulo-total")).toHaveText("Subtotal parcial");
    await expect(page.getByTestId("confirmar-venda")).toBeDisabled();
    await linha("Toalha de rosto").getByTestId("preco-linha").fill("15,00");
    await expect(page.getByTestId("rotulo-total")).toHaveText("Total");
    await page.getByTestId("voltar-catalogo").click();
    await bloco("Cabelo").click();
    await bloco("Pomadas").click();
    for (const nome of ["Pomada modeladora efeito matte", "Pomada brilho forte", "Pomada à base d'água"]) await adicionar(nome).click();
    await expect(page.getByTestId("linha-venda")).toHaveCount(15);
    // 2×32 + 28 + 15 + 22 + 2×42 + 4 + 6 + 5 + 7 + 18 + 15 + 35 + 30 + 29 = 362,00
    await expect(page.getByTestId("total-previa")).toHaveText(reais("362,00"));

    // ------------------------------------------- 2. carrinho cheio no computador
    const listaDoCarrinho = page.getByTestId("carrinho").locator("..");
    const confirmar = page.getByTestId("confirmar-venda");
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), "a página não rola").toBe(true);
    expect(await listaDoCarrinho.evaluate((el) => el.scrollHeight > el.clientHeight), "o carrinho rola por dentro").toBe(true);
    const caixaDoBotao = await confirmar.boundingBox();
    expect(caixaDoBotao && caixaDoBotao.y + caixaDoBotao.height <= 800, "confirmação na tela").toBe(true);
    await expect(page.getByTestId("vincular-cliente")).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath("balcao-computador-carrinho-cheio.png") });

    // Rolar o carrinho até o fim e mudar a quantidade da última linha: foco,
    // cursor e rolagem continuam.
    await listaDoCarrinho.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    const rolagemAntes = await listaDoCarrinho.evaluate((el) => el.scrollTop);
    const qtd = linha("Pomada à base d'água").getByTestId("quantidade-linha");
    await qtd.click();
    await qtd.press("End");
    await qtd.pressSequentially("2");
    await expect(qtd).toHaveValue("12");
    expect(await qtd.evaluate((el) => document.activeElement === el && (el as HTMLInputElement).selectionStart === 2)).toBe(true);
    expect(await listaDoCarrinho.evaluate((el) => el.scrollTop)).toBe(rolagemAntes);
    await page.getByRole("button", { name: "Aumentar Pomada à base d'água" }).click();
    await expect(qtd).toHaveValue("13");
    expect(await listaDoCarrinho.evaluate((el) => el.scrollTop)).toBe(rolagemAntes);
    // Preço: o cursor fica onde foi posto.
    const preco = linha("Toalha de rosto").getByTestId("preco-linha");
    await preco.click();
    await preco.press("Home");
    await preco.pressSequentially("1");
    await expect(preco).toHaveValue("115,00");
    expect(await preco.evaluate((el) => document.activeElement === el && (el as HTMLInputElement).selectionStart === 1)).toBe(true);
    await preco.fill("15,00");
    await qtd.fill("1");
    // O catálogo rola sem mexer no carrinho.
    const grade = page.getByTestId("grade-do-catalogo");
    const carrinhoAntes = await listaDoCarrinho.evaluate((el) => el.scrollTop);
    await grade.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    expect(await listaDoCarrinho.evaluate((el) => el.scrollTop)).toBe(carrinhoAntes);
    await expect(page.getByTestId("total-previa")).toHaveText(reais("362,00"));

    // ------------------------------------------- 3. celular
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("vista-catalogo")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("vista-carrinho")).toHaveText("Carrinho (15)");
    const resumo = page.getByTestId("resumo-do-carrinho");
    await expect(resumo).toContainText(reais("362,00"));
    const barra = page.getByRole("navigation", { name: "Áreas da conta" });
    const [r, b] = [await resumo.boundingBox(), await barra.boundingBox()];
    expect(r && b && r.y + r.height <= b.y + 0.5, "o resumo fica acima da barra de áreas").toBe(true);
    expect(await livre(catalogo.getByTestId("produto-venda").last())).toBe(true);
    await page.screenshot({ path: test.info().outputPath("balcao-celular-catalogo.png"), fullPage: true });
    await resumo.click();
    await expect(page.getByTestId("vista-carrinho")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("carrinho-do-balcao")).toBeVisible();
    for (const alvo of [page.getByRole("button", { name: "Diminuir Pente de madeira" }), page.getByTestId("vincular-cliente"), confirmar]) {
      expect(await livre(alvo), `${alvo}`).toBe(true);
    }
    await page.screenshot({ path: test.info().outputPath("balcao-celular-carrinho.png"), fullPage: true });
    // A quantidade mudada no celular mantém o foco no campo.
    const qtdCelular = linha("Café expresso").getByTestId("quantidade-linha");
    await qtdCelular.fill("3");
    expect(await qtdCelular.evaluate((el) => document.activeElement === el)).toBe(true);
    await qtdCelular.fill("1");
    // De volta ao catálogo: a mesma subcategoria (Pomadas).
    await page.getByTestId("vista-catalogo").click();
    await expect(page.getByRole("navigation", { name: "Caminho no catálogo" })).toContainText("Pomadas");
    await semRolagemHorizontal(page, "balcao");

    // ------------------------------------------- 4. confirma
    await page.setViewportSize({ width: 1280, height: 800 });
    const saldoAntes = (await db.query("SELECT balance_milli::int AS s FROM stock_products WHERE id = $1", [produtos.get("Pente de madeira")])).rows[0].s;
    await confirmar.click();
    const concluida = page.getByTestId("venda-concluida");
    await expect(concluida.getByTestId("total-confirmado")).toHaveText(reais("362,00"));
    await expect(concluida.getByTestId("forma-recebimento-venda")).toBeVisible();
    const [venda] = (
      await db.query("SELECT s.id, s.total_cents::int AS total, (SELECT count(*)::int FROM sale_items i WHERE i.sale_id = s.id) AS itens FROM sales s WHERE s.tenant_id = $1", [tenantId])
    ).rows;
    expect(venda).toMatchObject({ total: 36200, itens: 15 });
    expect((await db.query("SELECT balance_milli::int AS s FROM stock_products WHERE id = $1", [produtos.get("Pente de madeira")])).rows[0].s).toBe(saldoAntes - 1000);
    await page.screenshot({ path: test.info().outputPath("balcao-computador-concluida.png") });
    await concluida.getByTestId("nova-venda").click();
    await expect(page.getByTestId("carrinho-vazio")).toBeVisible();

    expect(erros).toEqual([]);
  } finally {
    await db.end();
  }
});
