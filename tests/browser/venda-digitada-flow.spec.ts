// VENDA DIGITADA (docs/plans/pdv-balcao.md, seção 3.3), pela tela, contra o
// backend real e o PostgreSQL DESCARTÁVEL. Conta e dados fictícios.
//
// 1. Menu: "Venda digitada" no grupo PDV, entre o Balcão e Vendas.
// 2. Valor obrigatório; com valor e descrição, a resposta perdida trava o
//    formulário e "Enviar de novo" devolve a MESMA venda (uma só no banco).
// 3. "Receber agora" (Pix); a venda não toca o estoque. Dinheiro entregue e
//    troco só existem com o controle de caixa ativo, que esta invocação não
//    libera: ficam no db-e2e (test/typed-sale.db-e2e-spec.ts).
// 4. Segunda venda sem descrição, com cliente do cadastro rápido.
// 5. Vendas e detalhe identificam "Venda digitada"; estorno e cancelamento
//    com motivo; o cancelamento avisa que nada volta ao estoque.
// 6. Celular: formulário sem rolagem horizontal e alcançável acima da barra.
// 7. Dono com a venda digitada negada pela plataforma: sem o item no menu e
//    o endereço avisa que não está disponível; o Balcão continua.
//
// Invocação própria (`npm run test:browser:venda-digitada`): 1 cadastro.
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-digitada-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);

async function semRolagemHorizontal(page: Page, nome: string) {
  for (const width of [1280, 390, 360]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${nome} ${width}`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function confirmarSenhaSePedir(page: Page, senha: string) {
  const apareceu = await page
    .getByTestId("confirmar-senha")
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (apareceu) {
    await page.getByLabel("Sua senha", { exact: true }).fill(senha);
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
  }
}

async function corrigir(page: Page, botao: "estornar-recebimento-venda" | "cancelar-venda", motivo: string) {
  await page.getByTestId(botao).click();
  const janela = page.getByRole("dialog");
  await janela.getByTestId("motivo-correcao").fill(motivo);
  await janela.getByTestId("confirmar-correcao").click();
  await confirmarSenhaSePedir(page, SENHA_DONO);
  await expect(page.getByTestId("motivo-correcao")).toHaveCount(0);
}

test("Venda digitada: registrar sem duplicar, receber, estornar e cancelar sem estoque, no computador e no celular", async ({ page }) => {
  test.setTimeout(240_000);
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  const marca = `dig-${id()}`;
  const db = await conectarBancoDeTeste();
  try {
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dona Fictícia da Venda Digitada",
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
    const contar = async (sql: string) => Number((await db.query<{ n: string }>(sql, [tenantId])).rows[0].n);
    const vendasDigitadas = () => contar("SELECT count(*)::text AS n FROM sales WHERE tenant_id = $1 AND kind = 'DIGITADA'");
    const movimentos = () => contar("SELECT count(*)::text AS n FROM stock_movements WHERE tenant_id = $1");

    // ------------------------------------------------------------- 1. menu
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/conta");
    const menu = page.getByRole("navigation", { name: "Áreas da conta" });
    const grupoPdv = menu.getByRole("list", { name: "PDV" });
    const ordem = grupoPdv.locator("a");
    await expect(ordem).toHaveText(["Balcão", "Venda digitada", "Vendas", "A receber"]);
    await grupoPdv.getByRole("link", { name: "Venda digitada" }).click();
    await expect(page).toHaveURL(/\/conta\/venda-digitada$/);
    await expect(page.getByRole("heading", { name: "Venda digitada", level: 1 })).toBeVisible();

    // ------------------------------------- 2. valor obrigatório e repetição
    const valor = page.getByTestId("valor-digitado");
    const confirmar = page.getByTestId("confirmar-venda-digitada");
    await confirmar.click();
    await expect(page.getByTestId("ajuda-valor")).toHaveText("Informe o valor da venda.");
    await expect(confirmar).toBeDisabled();
    await valor.fill("0");
    await expect(page.getByTestId("ajuda-valor")).toHaveText("O valor da venda precisa ser maior que zero.");
    await valor.fill("45,90");
    await page.getByTestId("descricao-digitada").fill("  Taxa   de entrega ");
    await expect(confirmar).toHaveText(/Registrar venda · R\$\s45,90/);
    await semRolagemHorizontal(page, "formulário");
    await page.screenshot({ path: test.info().outputPath("venda-digitada-computador-formulario.png") });

    // A primeira resposta se perde depois de gravada: resultado desconhecido.
    await page.route(
      "**/sales/typed",
      async (route) => {
        await route.fetch();
        await route.abort("failed");
      },
      { times: 1 },
    );
    await confirmar.click();
    await expect(page.getByTestId("venda-incerta")).toBeVisible();
    await expect(valor).toBeDisabled();
    await expect(confirmar).toHaveText("Enviar de novo");
    expect(await vendasDigitadas()).toBe(1);
    await confirmar.click();
    const concluida = page.getByTestId("venda-concluida");
    await expect(concluida).toContainText("Esta venda já estava registrada");
    await expect(concluida.getByTestId("total-confirmado")).toHaveText(/R\$\s45,90/);
    await expect(concluida.getByTestId("item-concluido")).toHaveText(/^Taxa de entrega · R\$\s45,90$/);
    expect(await vendasDigitadas()).toBe(1);

    // ------------------------------------------------- 3. receber agora
    await concluida.getByTestId("forma-recebimento-venda").selectOption("PIX");
    await expect(concluida.getByTestId("valor-entregue")).toHaveCount(0);
    await concluida.getByTestId("confirmar-recebimento-venda").click();
    await expect(concluida.getByTestId("recebimento-registrado")).toContainText("45,90");
    expect(await movimentos()).toBe(0);
    await page.screenshot({ path: test.info().outputPath("venda-digitada-computador-recebida.png") });

    // ------------------- 4. sem descrição, com cliente do cadastro rápido
    await concluida.getByTestId("nova-venda").click();
    await expect(valor).toHaveValue("");
    await valor.fill("12");
    await page.getByTestId("vincular-cliente").click();
    await page.getByLabel("Procurar cliente").fill("Olívia Teste");
    await page.getByTestId("cadastrar-cliente").click();
    const cadastro = page.getByTestId("cadastro-rapido-cliente");
    await expect(cadastro.getByTestId("cadastro-rapido-nome")).toHaveValue("Olívia Teste");
    await cadastro.getByTestId("salvar-e-vincular").click();
    await expect(page.getByTestId("cliente-escolhido")).toContainText("Olívia Teste");
    await confirmar.click();
    await expect(concluida).toContainText("Venda digitada registrada");
    await expect(concluida).toContainText("Olívia Teste");
    await expect(concluida.getByTestId("item-concluido")).toHaveText(/^Venda digitada · R\$\s12,00$/);
    expect(await vendasDigitadas()).toBe(2);

    // ------------------------------------ 5. lista, detalhe e correções
    await page.goto("/conta/vendas");
    const vendas = page.getByTestId("venda");
    await expect(vendas).toHaveCount(2);
    await expect(page.getByTestId("venda-itens")).toHaveText(["Venda digitada", "Venda digitada · Taxa de entrega"]);
    await vendas.filter({ hasText: "Taxa de entrega" }).getByRole("link").first().click();
    await expect(page.getByTestId("tipo-venda")).toHaveText("Venda digitada");
    await expect(page.getByRole("heading", { name: "Descrição" })).toBeVisible();
    await expect(page.getByTestId("itens-venda")).toContainText("Valor informado, sem produto e sem estoque");
    await expect(page.getByTestId("recebimento-da-venda")).toContainText("Pix");
    await corrigir(page, "estornar-recebimento-venda", "Cliente pagou por outro meio");
    await expect(page.getByTestId("situacao-recebimento")).toHaveText("Recebimento estornado");
    await page.getByTestId("cancelar-venda").click();
    await expect(page.getByRole("dialog")).toContainText("nada volta ao estoque, porque a venda digitada não tem produto");
    await page.getByRole("dialog").getByRole("button", { name: "Voltar" }).click();
    await corrigir(page, "cancelar-venda", "Lançada por engano");
    await expect(page.getByTestId("cancelamento")).toContainText("Nada voltou ao estoque");
    await expect(page.getByTestId("situacao-venda")).toHaveText("Venda cancelada");
    expect(await movimentos()).toBe(0);
    await page.screenshot({ path: test.info().outputPath("venda-digitada-computador-detalhe-cancelada.png"), fullPage: true });

    // ------------------------------------------------------- 6. celular
    await page.goto("/conta/venda-digitada");
    await page.setViewportSize({ width: 390, height: 664 });
    await valor.fill("7,50");
    await confirmar.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const livre = await confirmar.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!topo && (topo === el || el.contains(topo));
    });
    expect(livre, "botão coberto no celular").toBe(true);
    await page.screenshot({ path: test.info().outputPath("venda-digitada-celular-formulario.png"), fullPage: true });
    await semRolagemHorizontal(page, "celular");

    // ---------------- 7. venda digitada negada ao dono pela plataforma
    const negada = id();
    await db.query(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode)
       SELECT $1, m.tenant_id, m.id, 'VENDAS_DIGITAR', 'DENIED' FROM memberships m WHERE m.tenant_id = $2 AND m.role = 'DONO'`,
      [negada, tenantId],
    );
    try {
      await page.goto("/conta/venda-digitada");
      await expect(page.getByTestId("venda-digitada-indisponivel")).toBeVisible();
      await expect(menu.getByRole("link", { name: "Venda digitada" })).toHaveCount(0);
      await expect(menu.getByRole("link", { name: "Balcão" })).toBeVisible();
    } finally {
      await db.query("DELETE FROM membership_permission_overrides WHERE id = $1", [negada]);
    }
    expect(erros).toEqual([]);
  } finally {
    await db.end();
  }
});
