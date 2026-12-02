// BALCÃO no formato do protótipo (docs/plans/pdv-balcao.md, seção 9), pela
// tela, contra o backend real e o PostgreSQL DESCARTÁVEL. Conta e dados
// fictícios: quatro categorias, subcategorias, produto sem subcategoria e
// produto sem preço de venda (fica fora do Balcão até receber preço).
//
// 1. Computador: categorias em ordem alfabética, subcategorias, "Sem
//    subcategoria", voltar e trilha sem perder o carrinho; busca em todas as
//    categorias com o caminho do produto. Produto sem preço fora da
//    categoria e da busca; com o preço cadastrado, passa a aparecer.
// 2. Carrinho cheio (15 itens): a página não rola; carrinho e catálogo rolam
//    cada um por dentro; cliente, total e confirmação ficam na tela. Subtotal
//    parcial com quantidade vazia. Foco, cursor e rolagem ficam onde estavam
//    ao mudar quantidade e preço.
// 3. Celular: vistas Catálogo e Carrinho, resumo acima da barra de áreas,
//    controles alcançáveis; a vista Catálogo volta onde estava.
// 4. Preço retirado no Estoque com o item no carrinho: a confirmação recusa
//    com mensagem clara e a linha fica, marcada. Com o preço de volta,
//    confirma: uma venda com os 15 itens, estoque baixado; recebimento à
//    parte continua disponível.
// 5. Segundo teste: cadastro rápido de cliente dentro do Balcão e os cartões
//    destacados nos temas claro e escuro, no computador e no celular.
//
// Invocação própria (`npm run test:browser:balcao`): 2 cadastros.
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
    // Sem preço de venda, a toalha fica fora do Balcão (só no Estoque), também
    // na busca, inclusive para a dona, que altera preço.
    await expect(catalogo.getByTestId("produto-venda")).toHaveCount(1);
    await expect(catalogo).not.toContainText("Toalha de rosto");
    await adicionar("Navalha descartável (caixa)").click();
    await busca.fill("toalha");
    await expect(page.getByTestId("catalogo-vazio")).toContainText("Nenhum produto com “toalha”.");
    // Com o preço cadastrado no Estoque, ela passa a aparecer.
    await db.query("UPDATE stock_products SET sale_price_cents = 1500 WHERE id = $1", [produtos.get("Toalha de rosto")]);
    await busca.fill("Toalha");
    await expect(catalogo.getByTestId("produto-venda")).toHaveCount(1);
    await adicionar("Toalha de rosto").click();
    await page.getByRole("button", { name: "Limpar busca" }).click();
    // Quantidade vazia: subtotal parcial e confirmação bloqueada.
    await linha("Navalha descartável (caixa)").getByTestId("quantidade-linha").fill("");
    await expect(page.getByTestId("rotulo-total")).toHaveText("Subtotal parcial");
    await expect(page.getByTestId("confirmar-venda")).toBeDisabled();
    await linha("Navalha descartável (caixa)").getByTestId("quantidade-linha").fill("1");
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
    // Preço retirado no Estoque depois que a toalha entrou no carrinho: recusa
    // clara, a linha fica (marcada), nada gravado.
    await db.query("UPDATE stock_products SET sale_price_cents = NULL WHERE id = $1", [produtos.get("Toalha de rosto")]);
    await confirmar.click();
    await expect(page.getByTestId("erro-venda")).toContainText("\"Toalha de rosto\" está sem preço de venda no Estoque. Tire-o da venda ou cadastre o preço no Estoque.");
    await expect(linha("Toalha de rosto").getByTestId("aviso-linha")).toContainText("Sem preço de venda no Estoque");
    await expect(page.getByTestId("linha-venda")).toHaveCount(15);
    expect((await db.query("SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1", [tenantId])).rows[0].n).toBe(0);
    await page.screenshot({ path: test.info().outputPath("balcao-computador-preco-retirado.png") });
    await db.query("UPDATE stock_products SET sale_price_cents = 1500 WHERE id = $1", [produtos.get("Toalha de rosto")]);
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

/** Cor computada de uma propriedade do elemento. */
const cor = (alvo: Locator, prop: "backgroundColor" | "borderTopColor" | "outlineStyle") =>
  alvo.evaluate((el, p) => getComputedStyle(el)[p as "backgroundColor"], prop);

async function escolherTema(page: Page, rotulo: "Claro" | "Escuro" | "Azul e branco", valor: "claro" | "escuro" | "azul") {
  await page.getByTestId("abrir-menu-conta").click();
  await page.getByTestId("menu-conta").getByTestId("seletor-aparencia").getByText(rotulo, { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-tema", valor);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("menu-conta")).toHaveCount(0);
}

test("Balcão: cadastro rápido de cliente sem sair da venda e cartões destacados nos temas claro e escuro", async ({ page }) => {
  test.setTimeout(240_000);
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  const marca = `balc-${id()}`;
  const db = await conectarBancoDeTeste();
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dono Fictício do Cadastro Rápido",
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
    for (const [name, preco] of [
      ["Pomada modeladora", 3500],
      ["Shampoo neutro", 2800],
      ["Cera capilar", 3100],
      ["Toalha sem preço", null],
    ] as const) {
      const r = await page.request.post(`${base}/stock/products`, {
        data: { requestKey: chave(), name, description: null, internalCode: null, categoryId, subcategoryId: null, purpose: "VENDA", unit: "UN", minQuantityMilli: 0, initialQuantityMilli: 20_000, salePriceCents: preco },
      });
      expect(r.status(), await r.text()).toBe(200);
    }
    const existente = await page.request.post(`${base}/consumers`, {
      data: { name: "Rui Existente", whatsapp: "(11) 98888-1234", taxDocument: "529.982.247-25", requestKey: chave() },
    });
    expect(existente.status(), await existente.text()).toBe(201);
    const ruiId = ((await existente.json()) as { consumer: { id: string } }).consumer.id;
    const clientes = async (nome: string) =>
      (await db.query("SELECT id, whatsapp_normalized AS w, tax_document AS d FROM consumers WHERE tenant_id = $1 AND name = $2", [tenantId, nome])).rows as {
        id: string;
        w: string | null;
        d: string | null;
      }[];
    const postsDeCliente: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname === `/tenants/${tenantId}/consumers`) postsDeCliente.push(r.postData() ?? "");
    });

    // ------------------------------------------- carrinho com preço e quantidade
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/conta/balcao");
    await page.getByTestId("bloco-do-catalogo").filter({ hasText: "Cabelo" }).click();
    const catalogo = page.getByTestId("catalogo");
    await expect(catalogo.getByTestId("produto-venda")).toHaveCount(3);
    await expect(catalogo).not.toContainText("Toalha sem preço");
    await page.getByRole("button", { name: "Adicionar Pomada modeladora", exact: true }).click();
    await page.getByRole("button", { name: "Adicionar Shampoo neutro", exact: true }).click();
    const linha = (nome: string) => page.getByTestId("linha-venda").filter({ hasText: nome });
    await linha("Pomada modeladora").getByTestId("quantidade-linha").fill("3");
    await linha("Shampoo neutro").getByTestId("preco-linha").fill("19,90");
    // 3 × 35,00 + 19,90 = 124,90
    await expect(page.getByTestId("total-previa")).toHaveText(reais("124,90"));
    const carrinhoIntacto = async () => {
      await expect(page.getByTestId("linha-venda")).toHaveCount(2);
      await expect(linha("Pomada modeladora").getByTestId("quantidade-linha")).toHaveValue("3");
      await expect(linha("Shampoo neutro").getByTestId("preco-linha")).toHaveValue("19,90");
      await expect(page.getByTestId("total-previa")).toHaveText(reais("124,90"));
    };

    // ------------------------------------------- cartões nos dois temas
    // Fundo de verdade atrás dos cartões: o painel do catálogo (computador) ou a página (celular).
    const painel = page.getByRole("region", { name: "Catálogo" });
    const fundoAtras = async () => {
      const doPainel = await cor(painel, "backgroundColor");
      return doPainel === "rgba(0, 0, 0, 0)" ? page.evaluate(() => getComputedStyle(document.body).backgroundColor) : doPainel;
    };
    const noCarrinho = catalogo.getByTestId("produto-venda").filter({ hasText: "Pomada modeladora" });
    const fora = catalogo.getByTestId("produto-venda").filter({ hasText: "Cera capilar" });
    const botaoFora = page.getByRole("button", { name: "Adicionar Cera capilar", exact: true });
    // Tokens --color-balcao-cartao* de src/app/globals.css. Prévia aprovada nos temas claros:
    // cartão #DFE9FF com borda #B9CEF8 (hover #CFDEFF / #8FB0F2); no escuro, #1D2738 / #33466A
    // (hover #233149 / #4D6798).
    const claros = { fundo: "rgb(223, 233, 255)", borda: "rgb(185, 206, 248)", fundoHover: "rgb(207, 222, 255)", bordaHover: "rgb(143, 176, 242)" };
    const escuros = { fundo: "rgb(29, 39, 56)", borda: "rgb(51, 70, 106)", fundoHover: "rgb(35, 49, 73)", bordaHover: "rgb(77, 103, 152)" };
    for (const [rotulo, valor] of [
      ["Claro", "claro"],
      ["Escuro", "escuro"],
      ["Azul e branco", "azul"],
    ] as const) {
      const esperado = valor === "escuro" ? escuros : claros;
      await escolherTema(page, rotulo, valor);
      await page.mouse.move(0, 0);
      // O cartão tem transition-colors: depois da troca de tema a cor computada passa pelos
      // valores intermediários. toHaveCSS espera a cor final exata antes das comparações abaixo.
      await expect(fora).toHaveCSS("background-color", esperado.fundo);
      await expect(fora).toHaveCSS("border-top-color", esperado.borda);
      const area = await fundoAtras();
      if (valor !== "escuro") {
        // Prévia aprovada: catálogo branco.
        expect(area).toBe("rgb(255, 255, 255)");
      }
      // Superfície e borda do cartão diferentes do fundo da área.
      expect(await cor(fora, "backgroundColor"), `${valor}: cartão x área`).not.toBe(area);
      expect(await cor(fora, "borderTopColor"), `${valor}: borda x área`).not.toBe(area);
      // Já no carrinho: destaque discreto, diferente do cartão comum.
      await expect(noCarrinho).toHaveAttribute("data-no-carrinho", "true");
      expect(await cor(noCarrinho, "backgroundColor"), `${valor}: no carrinho`).not.toBe(await cor(fora, "backgroundColor"));
      expect(await cor(noCarrinho, "borderTopColor")).not.toBe(await cor(fora, "borderTopColor"));
      // Hover um pouco mais intenso (fundo e borda) e foco pelo teclado bem identificáveis.
      await fora.hover();
      await expect(fora).toHaveCSS("border-top-color", esperado.bordaHover);
      await expect(fora).toHaveCSS("background-color", esperado.fundoHover);
      await page.mouse.move(0, 0);
      await expect(fora).toHaveCSS("background-color", esperado.fundo);
      await botaoFora.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(botaoFora).toBeFocused();
      expect(await cor(fora, "outlineStyle"), `${valor}: foco`).toBe("solid");
      await page.screenshot({ path: test.info().outputPath(`balcao-tema-${valor}-computador.png`) });
      await page.getByRole("navigation", { name: "Caminho no catálogo" }).getByRole("button", { name: "Categorias" }).click();
      const blocoCabelo = page.getByTestId("bloco-do-catalogo").first();
      expect(await cor(blocoCabelo, "backgroundColor")).not.toBe(await fundoAtras());
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: test.info().outputPath(`balcao-tema-${valor}-celular-categorias.png`), fullPage: true });
      await blocoCabelo.click();
      expect(await cor(catalogo.getByTestId("produto-venda").first(), "backgroundColor")).not.toBe(await fundoAtras());
      await page.screenshot({ path: test.info().outputPath(`balcao-tema-${valor}-celular-produtos.png`), fullPage: true });
      await semRolagemHorizontal(page, `balcao-tema-${valor}`);
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    await escolherTema(page, "Claro", "claro");
    await carrinhoIntacto();

    // ------------------------------------------- cadastro só com o nome
    const listaDoCarrinho = page.getByTestId("carrinho").locator("..");
    const rolagemDoCarrinho = await listaDoCarrinho.evaluate((el) => el.scrollTop);
    const procurar = page.getByLabel("Procurar cliente");
    await page.getByTestId("vincular-cliente").click();
    await procurar.fill("Zélia Prado");
    await expect(page.getByTestId("sem-clientes")).toHaveText("Nenhum cliente ativo encontrado. Cadastre o cliente ou cancele para vender sem cliente.");
    await page.getByTestId("cadastrar-cliente").click();
    const formulario = page.getByTestId("cadastro-rapido-cliente");
    await expect(formulario.getByTestId("cadastro-rapido-nome")).toHaveValue("Zélia Prado");
    await page.screenshot({ path: test.info().outputPath("balcao-cadastro-rapido-computador.png") });
    // Documento inválido: recusado na tela, nada enviado.
    await formulario.getByTestId("cadastro-rapido-documento").fill("529.982.247-24");
    await formulario.getByTestId("salvar-e-vincular").click();
    await expect(formulario).toContainText("Informe um CPF ou CNPJ válido.");
    expect(postsDeCliente).toHaveLength(0);
    await formulario.getByTestId("cadastro-rapido-documento").fill("");
    await formulario.getByTestId("salvar-e-vincular").click();
    await expect(page.getByTestId("cliente-escolhido")).toHaveText("Zélia Prado · sem telefone");
    const [zelia] = await clientes("Zélia Prado");
    expect(zelia).toMatchObject({ w: null, d: null });
    await carrinhoIntacto();
    expect(await listaDoCarrinho.evaluate((el) => el.scrollTop)).toBe(rolagemDoCarrinho);

    // A busca do Balcão acha a recém-cadastrada sem maiúsculas nem acentos.
    await page.getByRole("button", { name: "Trocar cliente" }).click();
    await procurar.fill("ZELIA PRADO");
    await expect(page.getByTestId("resultado-cliente")).toHaveText(["Zélia Prado · sem telefone"]);
    await page.getByTestId("resultado-cliente").click();
    await expect(page.getByTestId("cliente-escolhido")).toHaveText("Zélia Prado · sem telefone");

    // ------------------------------------------- com os opcionais, clique duplo
    await page.getByRole("button", { name: "Trocar cliente" }).click();
    await procurar.fill("Ana Lúcia");
    await page.getByTestId("cadastrar-cliente").click();
    await formulario.getByTestId("cadastro-rapido-whatsapp").fill("(11) 97777-4321");
    await formulario.getByTestId("cadastro-rapido-documento").fill("11.222.333/0001-81");
    await formulario.getByTestId("salvar-e-vincular").dblclick();
    await expect(page.getByTestId("cliente-escolhido")).toHaveText("Ana Lúcia · final 4321");
    const anas = await clientes("Ana Lúcia");
    expect(anas).toHaveLength(1);
    expect(anas[0]).toMatchObject({ d: "11222333000181" });
    expect(anas[0].w).toMatch(/4321$/);

    // ------------------------------------------- CPF de cadastro existente: usar o existente
    await page.getByRole("button", { name: "Trocar cliente" }).click();
    await procurar.fill("Rui Novo");
    await page.getByTestId("cadastrar-cliente").click();
    await formulario.getByTestId("cadastro-rapido-documento").fill("529.982.247-25");
    await formulario.getByTestId("salvar-e-vincular").click();
    await expect(page.getByTestId("cadastro-rapido-falha")).toContainText("Já existe um cliente com este CPF/CNPJ");
    await expect(page.getByTestId("cadastro-outra-pessoa")).toHaveCount(0);
    await page.getByTestId("usar-cadastro-existente").filter({ hasText: "Rui Existente · final 1234" }).click();
    await expect(page.getByTestId("cliente-escolhido")).toHaveText("Rui Existente · final 1234");
    expect(await clientes("Rui Novo")).toEqual([]);

    // ------------------------------------------- telefone de cadastro existente: outra pessoa
    await page.getByRole("button", { name: "Trocar cliente" }).click();
    await procurar.fill("Bia Telles");
    await page.getByTestId("cadastrar-cliente").click();
    await formulario.getByTestId("cadastro-rapido-whatsapp").fill("(11) 98888-1234");
    await formulario.getByTestId("salvar-e-vincular").click();
    await expect(page.getByTestId("cadastro-rapido-falha")).toContainText("Já existe um cliente com este WhatsApp");
    await expect(page.getByTestId("usar-cadastro-existente")).toHaveText([/Rui Existente · final 1234/]);
    await page.getByTestId("cadastro-outra-pessoa").click();
    await expect(page.getByTestId("cliente-escolhido")).toHaveText("Bia Telles · final 1234");
    expect(await clientes("Bia Telles")).toHaveLength(1);

    // ------------------------------------------- cancelar não cria nem confirma
    await page.getByRole("button", { name: "Trocar cliente" }).click();
    await procurar.fill("Cancelado Teste");
    await page.getByTestId("cadastrar-cliente").click();
    await page.getByTestId("cancelar-cadastro-rapido").click();
    await expect(procurar).toBeVisible();
    expect(await clientes("Cancelado Teste")).toEqual([]);
    expect((await db.query("SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1", [tenantId])).rows[0].n).toBe(0);

    // ------------------------------------------- resposta perdida: só o mesmo envio
    let caiu = false;
    await page.route(`**/tenants/${tenantId}/consumers`, async (route) => {
      if (route.request().method() === "POST" && !caiu) {
        caiu = true;
        await route.fetch(); // o servidor grava; a resposta se perde
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await procurar.fill("Davi Rede");
    await page.getByTestId("cadastrar-cliente").click();
    await formulario.getByTestId("cadastro-rapido-whatsapp").fill("(11) 96666-2468");
    await formulario.getByTestId("salvar-e-vincular").click();
    await expect(page.getByTestId("cadastro-rapido-falha")).toContainText("A conexão caiu antes de o servidor confirmar");
    await expect(page.getByTestId("cliente-escolhido")).toHaveCount(0);
    await expect(formulario.getByTestId("cadastro-rapido-nome")).toHaveAttribute("readonly", "");
    await expect(formulario.getByTestId("salvar-e-vincular")).toHaveText("Enviar de novo");
    await formulario.getByTestId("salvar-e-vincular").click();
    await expect(page.getByTestId("cliente-escolhido")).toHaveText("Davi Rede · final 2468");
    await page.unroute(`**/tenants/${tenantId}/consumers`);
    const davis = await clientes("Davi Rede");
    expect(davis).toHaveLength(1);
    await carrinhoIntacto();

    // ------------------------------------------- celular: o formulário cabe e alcança
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("vista-carrinho").click();
    await page.getByRole("button", { name: "Trocar cliente" }).click();
    await procurar.fill("Eva Celular");
    await page.getByTestId("cadastrar-cliente").click();
    for (const alvo of [formulario.getByTestId("cadastro-rapido-nome"), formulario.getByTestId("salvar-e-vincular"), page.getByTestId("cancelar-cadastro-rapido")]) {
      expect(await livre(alvo), `${alvo}`).toBe(true);
    }
    await page.screenshot({ path: test.info().outputPath("balcao-cadastro-rapido-celular.png"), fullPage: true });
    await semRolagemHorizontal(page, "balcao-cadastro-rapido");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId("cancelar-cadastro-rapido").click();
    await procurar.fill("Davi Rede");
    await page.getByTestId("resultado-cliente").filter({ hasText: "Davi Rede" }).click();

    // ------------------------------------------- confirma com o cliente vinculado pelo ID
    await page.getByTestId("confirmar-venda").click();
    await expect(page.getByTestId("venda-concluida").getByTestId("total-confirmado")).toHaveText(reais("124,90"));
    const [venda] = (await db.query("SELECT consumer_id, total_cents::int AS total FROM sales WHERE tenant_id = $1", [tenantId])).rows;
    expect(venda).toEqual({ consumer_id: davis[0].id, total: 12490 });
    expect(davis[0].id).not.toBe(ruiId);
    expect(erros).toEqual([]);
  } finally {
    await db.end();
  }
});
