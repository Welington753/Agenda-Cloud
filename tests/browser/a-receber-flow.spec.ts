// A RECEBER (docs/plans/permissoes-individuais.md, seção 2.5), pela tela,
// contra o backend real e o PostgreSQL DESCARTÁVEL. Contas e dados fictícios.
//
// Rita é caixa: só recebe, e só vendas de outras pessoas (`VENDAS_RECEBER` e
// `VENDAS_RECEBER_OUTRAS`), sem Balcão e sem a consulta geral.
//
// 1. Ela entra direto em A receber; o menu não tem Balcão nem Vendas, e os
//    endereços deles voltam para A receber. A API recusa o resto.
// 2. A lista traz só as vendas a receber, sem telefone nem e-mail do cliente.
//    Busca pelo nome, sem acento, e pelo identificador que a tela mostra.
// 3. Detalhe limitado; a venda que outra pessoa recebeu não abre.
// 4. Resposta perdida ao receber: "Enviar de novo" devolve o MESMO
//    recebimento. A venda sai da lista e fica só o comprovante dela.
// 5. Outra pessoa recebe primeiro: recusa, sem segundo recebimento.
// 6. Recebimento dela estornado e venda recebida por outra pessoa: o detalhe
//    não oferece receber nem mostra o recebimento alheio.
// 7. Caixa ativo: sem o caixa aberto, recusa; aberto, o recebimento entra nele.
// 8. Celular: sem rolagem horizontal.
//
// Alcance próprio, isolamento entre estabelecimentos e modelo anterior ficam
// no db-e2e (backend/test/vendas-receber-cancelar-postgres.db-e2e-spec.ts).
// Invocação própria (`npm run test:browser:a-receber`): 1 cadastro e 1 login.
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-da-dona-receber-1";
const SENHA_RITA = "senha-da-rita-caixa-1";
const TELEFONE = "11987654321";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");

test("A receber: funcionária que só recebe vendas de outras pessoas, no computador e no celular", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const marca = `rec-${id()}`;
  const db = await conectarBancoDeTeste();
  let estabelecimento: string | undefined;
  const contexto = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dona Fictícia",
      businessName: `${marca} Loja`,
      email: `${marca}-dona@example.test`,
      password: SENHA_DONO,
    });
    const tenantId = dono.tenant.id;
    estabelecimento = tenantId;
    for (const recurso of ["feat_estoque", "feat_vendas"]) {
      await db.query(
        `INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, $3, true)
         ON CONFLICT (tenant_id, feature_id) DO UPDATE SET enabled = true`,
        [id(), tenantId, recurso],
      );
    }
    const base = `${API_DE_TESTE}/tenants/${tenantId}`;
    const enviar = async <T>(caminho: string, data: unknown): Promise<T> => {
      const r = await page.request.post(`${base}${caminho}`, { data });
      expect(r.ok(), `${caminho}: ${await r.text()}`).toBe(true);
      return (await r.json()) as T;
    };
    const { id: categoryId } = await enviar<{ id: string }>("/stock/categories", { name: "Cabelo" });
    const { product } = await enviar<{ product: { id: string } }>("/stock/products", {
      requestKey: chave(), name: "Pomada modeladora", description: null, internalCode: null, categoryId, subcategoryId: null,
      purpose: "VENDA", unit: "UN", minQuantityMilli: 0, initialQuantityMilli: 50_000, salePriceCents: 2500,
    });
    const jose = `c${chave().slice(0, 23)}`;
    await db.query(
      `INSERT INTO consumers (id, tenant_id, name, whatsapp, whatsapp_normalized, email, updated_at) VALUES ($1, $2, 'José Antônio', $3, $3, 'jose@example.test', now())`,
      [jose, tenantId, TELEFONE],
    );
    const vender = async (quantidade: number, consumerId: string | null = null) =>
      (
        await enviar<{ sale: { id: string } }>("/sales", {
          requestKey: chave(),
          consumerId,
          items: [{ productId: product.id, quantityMilli: quantidade * 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 2500, unitPriceCents: 2500 }],
        })
      ).sale.id;
    const hoje = async () => (await db.query<{ d: string }>("SELECT to_char(now() AT TIME ZONE timezone, 'YYYY-MM-DD') AS d FROM tenants WHERE id = $1", [tenantId])).rows[0].d;
    const donaRecebe = async (saleId: string) =>
      enviar<{ payment: { id: string } }>(`/sales/${saleId}/payments`, { requestKey: chave(), method: "PIX", receivedOn: await hoje() });
    const doJose = await vender(2, jose);
    const semCliente = await vender(1);
    const digitada = (await enviar<{ sale: { id: string } }>("/sales/typed", { requestKey: chave(), consumerId: null, description: "Conserto", amountCents: 4200 })).sale.id;
    const jaRecebida = await vender(3);
    await donaRecebe(jaRecebida);
    const senha = await page.request.post(`${API_DE_TESTE}/platform/reauth`, { data: { password: SENHA_DONO } });
    expect(senha.ok(), await senha.text()).toBe(true);
    await enviar("/team/individual-accounts", {
      requestKey: chave(), name: "Rita Caixa", username: `rita@${marca}`, password: SENHA_RITA, jobTitle: "Caixa", professionalId: null,
      granted: ["VENDAS_RECEBER", "VENDAS_RECEBER_OUTRAS"],
    });
    const recebimentos = async (saleId: string) =>
      Number((await db.query<{ n: string }>("SELECT count(*)::text AS n FROM sale_payments WHERE tenant_id = $1 AND sale_id = $2", [tenantId, saleId])).rows[0].n);

    // ------------------------------------------------- 1. entrada e menu
    const rita = await contexto.newPage();
    const erros: string[] = [];
    rita.on("pageerror", (e) => erros.push(e.message));
    await rita.goto("/login");
    await rita.getByLabel("E-mail ou login").fill(`rita@${marca}`);
    await rita.getByLabel("Senha", { exact: true }).fill(SENHA_RITA);
    const primeiraLista = rita.waitForResponse((r) => r.url().includes("/sales/receivable"));
    await rita.getByRole("button", { name: "Entrar" }).click();
    await expect(rita).toHaveURL(/\/conta\/a-receber$/);
    await expect(rita.getByRole("navigation", { name: "Áreas da conta" }).getByRole("link")).toHaveText(["A receber", "Configurações"]);

    // ------------------------------------------------- 2. lista e busca
    const linhas = rita.getByTestId("venda-a-receber");
    const linha = (saleId: string) => linhas.filter({ hasText: saleId.slice(-6) });
    const busca = rita.getByTestId("busca-a-receber");
    await expect(linhas).toHaveCount(3);
    await expect(linha(doJose)).toContainText("José Antônio");
    await expect(linha(doJose)).toContainText(/R\$\s50,00/);
    await expect(linha(doJose)).toContainText("registrada por Dona Fictícia");
    await expect(linha(digitada)).toContainText("Conserto");
    await expect(linha(jaRecebida)).toHaveCount(0);
    const corpo = await (await primeiraLista).text();
    for (const proibido of [TELEFONE, "4321", "jose@example.test", "whatsapp", "email"]) expect(corpo, proibido).not.toContain(proibido);
    await rita.screenshot({ path: test.info().outputPath("a-receber-computador.png"), fullPage: true });
    await busca.fill("jose antonio");
    await expect(linhas).toHaveCount(1);
    await expect(linha(doJose)).toBeVisible();
    await busca.fill(semCliente.slice(-6));
    await expect(linha(semCliente)).toBeVisible();
    await expect(linhas).toHaveCount(1);
    await busca.fill(jaRecebida.slice(-6));
    await expect(rita.getByTestId("nada-a-receber")).toHaveText("Nenhuma venda a receber com essa busca.");
    await busca.fill("");
    await expect(linhas).toHaveCount(3);

    // O que ela não tem: endereços voltam e a API recusa.
    for (const fechada of ["/conta/vendas", "/conta/balcao", "/conta/clientes"]) {
      await rita.goto(fechada);
      await expect(rita, fechada).toHaveURL(/\/conta\/a-receber$/);
    }
    for (const rota of ["/sales?scope=all", "/sales?scope=mine", "/sales/payments?scope=all", "/sales/catalog", `/consumers/${jose}`]) {
      expect((await contexto.request.get(`${base}${rota}`)).status(), rota).toBe(403);
    }

    // ------------------------------------------------- 3. detalhe limitado
    await linha(doJose).getByTestId("detalhe-a-receber").click();
    await expect(rita).toHaveURL(new RegExp(`/conta/vendas/${doJose}$`));
    await expect(rita.getByTestId("detalhe-total")).toHaveText(/R\$\s50,00/);
    await expect(rita.getByTestId("detalhe-venda")).not.toContainText("sugerido");
    await expect(rita.getByTestId("receber-venda-detalhe")).toBeVisible();
    await expect(rita.getByTestId("cancelar-venda")).toHaveCount(0);
    await expect(rita.getByRole("main")).not.toContainText("4321");
    await rita.goto(`/conta/vendas/${jaRecebida}`);
    await expect(rita.getByTestId("erro-detalhe-venda")).toHaveText("Venda não encontrada, ou fora do que sua conta pode ver.");
    await rita.getByRole("link", { name: "Voltar para A receber" }).click();

    // ------------------------------------------------- 4. resposta perdida
    await linha(doJose).getByTestId("receber-da-lista").click();
    let perdida = false;
    await rita.route(`**/tenants/${tenantId}/sales/${doJose}/payments`, async (rota) => {
      if (rota.request().method() !== "POST" || perdida) return rota.continue();
      perdida = true;
      await rota.fetch();
      await rota.abort("failed");
    });
    const confirmar = rita.getByTestId("confirmar-recebimento-venda");
    await confirmar.click();
    await expect(rita.getByTestId("recebimento-incerto")).toBeVisible();
    await expect(busca).toBeDisabled();
    await expect(linha(semCliente).getByTestId("receber-da-lista")).toBeDisabled();
    await expect(confirmar).toHaveText("Enviar de novo");
    await confirmar.click();
    await expect(rita.getByTestId("venda-recebida")).toContainText("Este recebimento já estava registrado.");
    expect(await recebimentos(doJose)).toBe(1);
    await expect(linha(doJose)).toHaveCount(0);
    await expect(linhas).toHaveCount(2);
    await expect(rita.getByTestId("recebimento-venda")).toHaveCount(1);
    await rita.screenshot({ path: test.info().outputPath("a-receber-recebida.png"), fullPage: true });
    await rita.getByTestId("ver-recebimento").click();
    await expect(rita.getByTestId("detalhe-recebido")).toHaveText(/R\$\s50,00/);
    await expect(rita.getByTestId("recebimento-da-venda")).toHaveCount(1);
    await expect(rita.getByTestId("receber-venda-detalhe")).toHaveCount(0);
    await rita.screenshot({ path: test.info().outputPath("a-receber-comprovante.png"), fullPage: true });

    // -------------------------------------- 5. outra pessoa recebe primeiro
    await rita.goto("/conta/a-receber");
    await linha(semCliente).getByTestId("receber-da-lista").click();
    await donaRecebe(semCliente);
    await confirmar.click();
    await expect(rita.getByTestId("erro-receber-venda")).toBeVisible();
    expect(await recebimentos(semCliente)).toBe(1);
    await rita.getByRole("button", { name: "Agora não" }).click();
    await expect(linhas).toHaveCount(1);
    await expect(linha(digitada)).toBeVisible();
    expect((await contexto.request.get(`${base}/sales/${semCliente}`)).status()).toBe(404);

    // ------------------ 6. o dela estornado, e a venda recebida por outra
    const [{ id: dela }] = (await db.query<{ id: string }>("SELECT id FROM sale_payments WHERE sale_id = $1", [doJose])).rows;
    await enviar(`/sales/payments/${dela}/refund`, { reason: "Forma errada" });
    await donaRecebe(doJose);
    await rita.goto(`/conta/vendas/${doJose}`);
    await expect(rita.getByTestId("nao-esta-a-receber")).toBeVisible();
    await expect(rita.getByTestId("receber-venda-detalhe")).toHaveCount(0);
    await expect(rita.getByTestId("recebimento-da-venda")).toHaveCount(1);
    await expect(rita.getByTestId("recebimento-da-venda")).toContainText("Estornado");

    // ------------------------------------------------- 7. caixa ativo
    await db.query(`UPDATE tenants SET cash_control_enabled_at = now(), cash_control_enabled_by_user_id = $2, cash_control_request_key = $3 WHERE id = $1`, [
      tenantId, dono.user.id, chave(),
    ]);
    await db.query(
      `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode)
       SELECT $2, m.tenant_id, m.id, 'CAIXA_ABRIR', 'GRANTED' FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND u.username = $3`,
      [tenantId, id(), `rita@${marca}`],
    );
    await rita.setViewportSize({ width: 390, height: 844 });
    await rita.goto("/conta/a-receber");
    await expect(rita.getByRole("navigation", { name: "Áreas da conta" }).getByRole("link")).toHaveText(["Meu caixa", "A receber", "Configurações"]);
    await linha(digitada).getByTestId("receber-da-lista").click();
    await rita.getByTestId("forma-recebimento-venda").selectOption("DINHEIRO");
    await rita.getByTestId("valor-entregue").fill("50,00");
    await expect(rita.getByTestId("troco")).toContainText(/R\$\s8,00/);
    await confirmar.click();
    await expect(rita.getByTestId("erro-receber-venda")).toContainText("Seu caixa não está aberto.");
    expect(await recebimentos(digitada)).toBe(0);
    expect((await contexto.request.post(`${base}/cash-sessions`, { data: { requestKey: chave(), openingCents: 0 } })).ok()).toBe(true);
    // ------------------------------------------------- 8. celular
    for (const width of [390, 360]) {
      await rita.setViewportSize({ width, height: 844 });
      expect(await rita.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `largura ${width}`).toBe(true);
    }
    await rita.screenshot({ path: test.info().outputPath("a-receber-celular.png"), fullPage: true });
    await confirmar.click();
    await expect(rita.getByTestId("venda-recebida")).toContainText(/Recebimento de R\$\s42,00 registrado\./);
    await expect(rita.getByTestId("nada-a-receber")).toHaveText("Nenhuma venda a receber.");
    const [{ n }] = (
      await db.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM sale_payments p JOIN cash_sessions s ON s.id = p.cash_session_id JOIN memberships m ON m.id = s.membership_id JOIN users u ON u.id = m.user_id
          WHERE p.sale_id = $1 AND u.username = $2`,
        [digitada, `rita@${marca}`],
      )
    ).rows;
    expect(n).toBe("1");
    expect(erros).toEqual([]);
  } finally {
    try {
      // Acesso individual tem papel interno GERENTE: suspende o deste
      // estabelecimento (levantamento de `pilot-team-manager-check`).
      if (estabelecimento) {
        await db.query("UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = $1 AND role = 'GERENTE' AND status = 'ACTIVE'", [estabelecimento]);
      }
    } finally {
      await contexto.close();
      await db.end();
    }
  }
});
