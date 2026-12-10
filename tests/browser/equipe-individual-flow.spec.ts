// "Equipe e acessos" com PERMISSÕES INDIVIDUAIS, de ponta a ponta, pela tela,
// contra o backend real e o PostgreSQL DESCARTÁVEL
// (docs/plans/permissoes-individuais.md, etapa 3, bloco 3).
//
// 1. "Criar acesso" é a única ação de criação da tela, sem perfil pronto e sem
//    o papel interno à vista. O dono cria o acesso de Carla (cargo livre
//    "Caixa", sem profissional da Agenda) com login e a senha que ele escolhe,
//    marcando na matriz: busca, dependência trazida junto e travada, sugestão
//    que não se marca sozinha, própria agenda bloqueada sem profissional. O
//    vínculo nasce INDIVIDUAL, com as linhas exatamente iguais ao conjunto
//    marcado.
// 2. Carla entra pelo CELULAR, com a senha, sem troca obrigatória: o menu
//    mostra só o que foi concedido; ela lança uma entrada de estoque (o
//    permitido); "Novo produto" não aparece e a API recusa o cadastro, as
//    páginas não concedidas pelo endereço levam para fora delas e a API recusa
//    o resto. O Perfil não a chama de "Gerente".
// 3. O dono retira o estoque e troca o cargo: a tela mostra o que sai; a
//    retirada vale na próxima requisição de Carla, com a sessão aberta, e a
//    tela de movimentações deixa de abrir para ela.
// 4. Versão esperada: outra tela muda o acesso enquanto o dono edita; salvar
//    recebe a recusa e nada é gravado.
// 5. Conversão: um acesso do modelo anterior (perfil Profissional, criado pela
//    rota antiga, que não tem mais tela) mostra o que vale hoje e só passa
//    para as permissões individuais com a confirmação explícita do dono.
// 6. Sem rolagem horizontal em 1280, 390 e 360 px, claro e escuro, com
//    capturas do computador e do celular.
//
// Invocação própria (`npm run test:browser:equipe-individual`): 1 aceite de
// convite e 1 login.
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-individual-1";
const SENHA_CARLA = "senha-da-carla-caixa-1";
const SENHA_BRUNO = "senha-do-bruno-legado-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");

/** Sem rolagem horizontal em 1280, 390 e 360 px, claro e escuro. Guarda a
 * tela do computador (1280, claro) e a do celular (390, escuro) com o nome
 * do passo. */
async function semRolagemHorizontal(page: Page, nome: string) {
  const original = page.viewportSize();
  for (const tema of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: tema });
    for (const width of [1280, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${nome} ${tema} ${width}`).toBe(true);
      if (tema === "light" && width === 1280) {
        await page.screenshot({ path: test.info().outputPath(`${nome}-computador.png`), fullPage: true });
      }
      if (tema === "dark" && width === 390) {
        await page.screenshot({ path: test.info().outputPath(`${nome}-celular.png`), fullPage: true });
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(original ?? { width: 1280, height: 844 });
}

/** O pedido de senha só aparece depois da resposta do servidor (403
 * REAUTENTICACAO_NECESSARIA): espera um pouco por ele antes de seguir. */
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

/** Contexto de celular (tela pequena, toque), como no aparelho da funcionária. */
async function celular(browser: Browser) {
  const contexto = await browser.newContext({ ...devices["Pixel 7"] });
  return { contexto, page: await contexto.newPage() };
}

test("dono cria acesso individual com cargo livre; funcionária no celular faz só o concedido; retirada, versão e conversão", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const marca = `indiv-${id()}`;
  const loginCarla = `carla@${marca}`;
  const db = await conectarBancoDeTeste();
  const main = page.getByRole("main");
  /** O banco descartável é o mesmo da segunda passada do db-e2e no CI, e o
   * levantamento de `pilot-team-manager-check` lista só os primeiros
   * estabelecimentos com gerente ativo. Todo acesso individual tem papel
   * interno GERENTE: o `finally` suspende os deste estabelecimento (e só
   * deste), também quando o teste falha. */
  let estabelecimento: string | undefined;
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dona Individual",
      businessName: `${marca} Loja`,
      email: `${marca}-dona@example.test`,
      password: SENHA_DONO,
    });
    const tenantId = dono.tenant.id;
    estabelecimento = tenantId;
    for (const recurso of ["feat_estoque", "feat_vendas"]) {
      await db.query(`INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, $3, true)`, [
        id(),
        tenantId,
        recurso,
      ]);
    }
    const base = `${API_DE_TESTE}/tenants/${tenantId}`;
    const prof = await page.request.post(`${base}/professionals`, { data: { name: "Bruno Reis", serviceIds: [] } });
    expect(prof.status(), await prof.text()).toBe(201);
    const brunoProfId = ((await prof.json()) as { professional: { id: string } }).professional.id;
    const categoria = await page.request.post(`${base}/stock/categories`, { data: { name: "Cabelo" } });
    expect(categoria.status(), await categoria.text()).toBe(200);
    const categoryId = ((await categoria.json()) as { id: string }).id;
    const produtoNovo = (name: string) => ({
      requestKey: chave(),
      name,
      description: null,
      internalCode: null,
      categoryId,
      purpose: "VENDA",
      unit: "UN",
      minQuantityMilli: 1000,
      initialQuantityMilli: 5000,
      salePriceCents: 2500,
    });
    const shampoo = await page.request.post(`${base}/stock/products`, { data: produtoNovo("Shampoo neutro") });
    expect(shampoo.status(), await shampoo.text()).toBe(200);
    const shampooId = ((await shampoo.json()) as { product: { id: string } }).product.id;
    const saldoDoShampoo = async () =>
      Number((await db.query("SELECT balance_milli FROM stock_products WHERE id = $1", [shampooId])).rows[0].balance_milli);

    // ---------------------------------------- 1. o dono cria o acesso de Carla
    await page.goto("/conta/configuracoes/equipe");
    await expect(main.getByRole("heading", { name: "Equipe e acessos" })).toBeVisible();
    // Uma ação só de criação; a forma antiga, por perfil, não existe mais.
    await expect(main.getByRole("button", { name: /^Criar acesso/ })).toHaveCount(2); // a geral e a do Bruno, sem acesso
    await expect(main.getByRole("button", { name: /permissões individuais/ })).toHaveCount(0);
    await main.getByRole("button", { name: "Criar acesso", exact: true }).click();
    const form = page.getByTestId("criar-acesso-individual");
    await expect(form.getByRole("heading", { name: "Criar acesso" })).toBeVisible();
    // Sem o papel interno: o cargo é livre e opcional. Os modelos de acesso
    // só sugerem (tests/browser/modelos-de-acesso-flow.spec.ts): começa em
    // Personalizado, sem nada marcado.
    await expect(form.getByTestId("modelo-PERSONALIZADO").getByRole("radio")).toBeChecked();
    await expect(form.getByTestId("resumo-individual")).toContainText("Nenhuma permissão");
    await expect(form.getByTestId("cargo-individual")).not.toHaveAttribute("required", "");
    await form.getByLabel("Nome da pessoa").fill("Carla Souza");
    await form.getByTestId("cargo-individual").fill("Caixa");
    await form.getByLabel("Login").fill(loginCarla);
    await form.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
    await form.getByLabel("Confirmar senha").fill(SENHA_CARLA);

    const caixa = (permissao: string) => form.getByTestId(`individual-${permissao}`).getByRole("checkbox");
    // Sem profissional ligado, a própria agenda fica bloqueada, com o motivo.
    await expect(caixa("ATENDIMENTO_PROPRIO_VER")).toBeDisabled();
    await expect(form.getByTestId("individual-ATENDIMENTO_PROPRIO_VER")).toContainText("Exige um profissional da Agenda");
    // O que não existe nesta versão não aparece para marcar.
    for (const fora of ["EQUIPE_GERENCIAR", "CAIXA_ABRIR", "ESTOQUE_GERENCIAR"]) {
      await expect(form.getByTestId(`individual-${fora}`)).toHaveCount(0);
    }
    // Busca filtra a matriz.
    await form.getByTestId("busca-permissao").fill("estoque");
    await expect(form.getByTestId("individual-area-VENDAS")).toHaveCount(0);
    await expect(form.getByTestId("individual-area-ESTOQUE")).toBeVisible();
    // Marcar "Lançar entradas e saídas" traz "Ver estoque", que fica travado.
    await caixa("ESTOQUE_MOVIMENTAR").check();
    await expect(caixa("ESTOQUE_VISUALIZAR")).toBeChecked();
    await expect(caixa("ESTOQUE_VISUALIZAR")).toBeDisabled();
    await expect(form.getByTestId("individual-ESTOQUE_VISUALIZAR")).toContainText("Necessária para: lançar entradas e saídas");
    await form.getByTestId("busca-permissao").fill("");
    // "Receber as próprias vendas" sugere "Registrar vendas", sem marcar.
    await caixa("VENDAS_RECEBER").check();
    await expect(caixa("VENDAS_REGISTRAR")).not.toBeChecked();
    await expect(form.getByTestId("sugestoes-individuais")).toContainText("registrar vendas");
    await caixa("VENDAS_REGISTRAR").check();
    await expect(form.getByTestId("sugestoes-individuais")).toHaveCount(0);
    const resumo = form.getByTestId("resumo-individual");
    await expect(resumo).toContainText("Estoque: ver estoque; lançar entradas e saídas");
    await expect(resumo).toContainText("Vendas: registrar vendas; receber as próprias vendas");
    await expect(resumo).not.toContainText("cancelar");
    await semRolagemHorizontal(page, "1-dono-criar-acesso");

    await form.getByRole("button", { name: "Criar acesso" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(page.getByTestId("acesso-criado-usuario")).toHaveText(loginCarla);
    await page.getByTestId("acesso-individual-criado").getByRole("button", { name: "Concluir" }).click();

    const cartaoCarla = page.getByTestId("acesso-equipe").filter({ hasText: "Carla Souza" });
    await expect(cartaoCarla.getByTestId("cargo-acesso")).toHaveText("Caixa");
    await expect(cartaoCarla.getByTestId("modelo-individual")).toBeVisible();
    await expect(cartaoCarla.getByTestId("perfil-acesso")).toHaveCount(0);
    await expect(cartaoCarla.getByTestId("permissoes-efetivas")).toContainText("Lançar entradas e saídas");
    await expect(page.getByTestId("vagas-equipe")).toHaveText("1 de 5 acessos utilizados");
    await semRolagemHorizontal(page, "1-dono-acesso-criado");
    const [vinculo] = (
      await db.query(
        `SELECT m.id, m.access_model, m.job_title, m.role::text AS role, m.professional_id, u.must_change_password
           FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.username = $1`,
        [loginCarla],
      )
    ).rows;
    expect(vinculo).toMatchObject({
      access_model: "INDIVIDUAL",
      job_title: "Caixa",
      role: "GERENTE",
      professional_id: null,
      must_change_password: false,
    });
    const linhas = async () =>
      (
        await db.query(
          `SELECT permission::text || ':' || mode::text AS l FROM membership_permission_overrides WHERE membership_id = $1 ORDER BY 1`,
          [vinculo.id],
        )
      ).rows.map((r: { l: string }) => r.l);
    expect(await linhas()).toEqual([
      "ESTOQUE_MOVIMENTAR:GRANTED",
      "ESTOQUE_VISUALIZAR:GRANTED",
      "VENDAS_RECEBER:GRANTED",
      "VENDAS_REGISTRAR:GRANTED",
    ]);

    // ------------------------------------------- 2. Carla entra pelo celular
    const c = await celular(browser);
    const cp = c.page;
    try {
      await cp.goto("/login");
      await cp.getByLabel("E-mail ou login").fill(loginCarla);
      await cp.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
      await cp.getByRole("button", { name: "Entrar" }).click();
      // Quem vende começa no Balcão.
      await expect(cp).toHaveURL(/\/conta\/balcao/);
      const nav = cp.getByRole("navigation", { name: "Áreas da conta" });
      await expect(nav.getByRole("link")).toHaveText([
        "Balcão",
        "Vendas",
        "A receber",
        "Produtos",
        "Categorias",
        "Movimentações",
        "Conferência de estoque",
        "Configurações",
      ]);
      await semRolagemHorizontal(cp, "2-funcionaria-vendas");

      // O permitido: lançar uma entrada de estoque, pela tela.
      await cp.goto("/conta/estoque/movimentacoes");
      await cp.getByRole("button", { name: "Registrar movimentação" }).click();
      const movimento = cp.getByTestId("painel-movimentacao");
      await movimento.getByLabel("Produto").selectOption({ label: "Shampoo neutro (5 UN)" });
      await movimento.getByLabel("Tipo").selectOption("ENTRADA_COMPRA");
      await movimento.getByLabel(/^Quantidade/).fill("2");
      await expect(movimento.getByTestId("previa-saldo")).toContainText("7 UN");
      await semRolagemHorizontal(cp, "2-funcionaria-lanca-entrada");
      await movimento.getByRole("button", { name: "Registrar", exact: true }).click();
      await expect(movimento).toHaveCount(0);
      await expect(cp.getByRole("table", { name: "Histórico de movimentações" }).locator("tbody tr").first()).toContainText("5 UN → 7 UN");
      expect(await saldoDoShampoo()).toBe(7000);

      // O bloqueado: cadastrar produto não aparece e a API recusa.
      await cp.goto("/conta/estoque/produtos");
      await expect(cp.getByRole("main")).toContainText("Shampoo neutro");
      await expect(cp.getByRole("button", { name: "Novo produto" })).toHaveCount(0);
      const api = cp.request;
      expect((await api.post(`${base}/stock/products`, { data: produtoNovo("Produto da Carla") })).status()).toBe(403);
      for (const caminho of ["/conta/clientes", "/conta/agendamentos", "/conta/configuracoes/equipe", "/conta/visao-geral"]) {
        await cp.goto(caminho);
        await expect(cp, caminho).not.toHaveURL(new RegExp(`${caminho}$`));
      }
      for (const caminho of ["team", "consumers/page", "payments", "dashboard", "appointments?date=2026-12-01"]) {
        expect([403, 404], caminho).toContain((await api.get(`${base}/${caminho}`)).status());
      }
      expect((await api.get(`${base}/stock/products`)).status()).toBe(200);
      expect((await api.get(`${base}/sales/receivable`)).status()).toBe(200);
      // Nenhum corpo escolhe papel nem modelo: a rota do dono recusa Carla.
      const tentativa = await api.put(`${base}/team/members/${vinculo.id}/individual-access`, {
        data: { expectedVersion: "0".repeat(24), jobTitle: "Dona", professionalId: null, granted: ["CONSUMIDORES_VISUALIZAR"] },
      });
      expect([403, 404]).toContain(tentativa.status());
      // O papel interno não aparece para ela como cargo.
      await cp.goto("/conta/configuracoes/perfil");
      await expect(cp.getByTestId("perfil-acessos")).toContainText(`${marca} Loja · Equipe`);
      await expect(cp.getByTestId("perfil-acessos")).not.toContainText("Gerente");

      // ------------------------- 3. o dono retira o estoque e troca o cargo
      await cartaoCarla.getByRole("button", { name: "Editar acesso" }).click();
      const edicao = cartaoCarla.getByTestId("editar-acesso-individual");
      await edicao.getByTestId("cargo-individual").fill("Caixa e vendas");
      await edicao.getByTestId("individual-ESTOQUE_MOVIMENTAR").getByRole("checkbox").uncheck();
      await edicao.getByTestId("individual-ESTOQUE_VISUALIZAR").getByRole("checkbox").uncheck();
      await expect(edicao.getByTestId("diferencas-individuais")).toContainText("Deixa de poder: ver estoque; lançar entradas e saídas");
      await semRolagemHorizontal(page, "3-dono-retira-estoque");
      await edicao.getByRole("button", { name: "Salvar acesso" }).click();
      await confirmarSenhaSePedir(page, SENHA_DONO);
      await expect(cartaoCarla.getByTestId("cargo-acesso")).toHaveText("Caixa e vendas");
      await expect(cartaoCarla.getByTestId("permissoes-efetivas")).not.toContainText("estoque");
      expect(await linhas()).toEqual(["VENDAS_RECEBER:GRANTED", "VENDAS_REGISTRAR:GRANTED"]);
      // Vale na próxima requisição de Carla, com a sessão aberta.
      expect((await api.get(`${base}/stock/products`)).status()).toBe(403);
      expect((await api.get(`${base}/sales/receivable`)).status()).toBe(200);
      // Na tela, as movimentações deixam de abrir e somem do menu.
      await cp.goto("/conta/estoque/movimentacoes");
      await expect(cp).not.toHaveURL(/\/conta\/estoque\/movimentacoes$/);
      await expect(nav.getByRole("link")).toHaveText(["Balcão", "Vendas", "A receber", "Configurações"]);
      await semRolagemHorizontal(cp, "3-funcionaria-sem-estoque");
      expect(await saldoDoShampoo()).toBe(7000);

      // ------------------------------- 4. outra tela mudou o acesso
      await cartaoCarla.getByRole("button", { name: "Editar acesso" }).click();
      await db.query(`UPDATE memberships SET job_title = 'Mudado em outra tela' WHERE id = $1`, [vinculo.id]);
      await edicao.getByTestId("individual-VENDAS_RECEBER").getByRole("checkbox").uncheck();
      await edicao.getByRole("button", { name: "Salvar acesso" }).click();
      await confirmarSenhaSePedir(page, SENHA_DONO);
      await expect(edicao.getByTestId("erro-acesso-individual")).toContainText("mudou desde que você abriu a tela");
      expect(await linhas()).toEqual(["VENDAS_RECEBER:GRANTED", "VENDAS_REGISTRAR:GRANTED"]);
      await edicao.getByRole("button", { name: "Cancelar" }).click();
    } finally {
      await c.contexto.close();
    }

    // -------------------------- 5. conversão de um acesso do modelo anterior
    // A criação por perfil não tem mais tela; a rota antiga continua na API e
    // aqui só monta um acesso do modelo anterior, como os que já existem.
    const legado = await page.request.post(`${base}/team/staff-accounts`, {
      data: {
        requestKey: id().padEnd(32, "0"),
        role: "PROFISSIONAL",
        professionalId: brunoProfId,
        name: "Bruno Reis",
        username: `bruno@${marca}`,
        permissions: ["ATENDIMENTO_PROPRIO_INICIAR"],
        password: SENHA_BRUNO,
      },
    });
    expect(legado.status(), await legado.text()).toBe(200);
    await page.getByRole("button", { name: "Atualizar" }).click();
    const cartaoBruno = page.getByTestId("acesso-equipe").filter({ hasText: "Bruno Reis" });
    await expect(cartaoBruno.getByTestId("perfil-acesso")).toHaveText("Profissional");
    // A manutenção do modelo anterior continua no cartão.
    await expect(cartaoBruno.getByRole("button", { name: "Editar permissões" })).toBeVisible();
    await cartaoBruno.getByRole("button", { name: "Passar para permissões individuais" }).click();
    const conversao = cartaoBruno.getByTestId("converter-acesso");
    await expect(conversao.getByTestId("acesso-de-hoje")).toContainText("Ver a própria agenda; Iniciar os próprios atendimentos");
    await expect(conversao.getByTestId("individual-ATENDIMENTO_PROPRIO_INICIAR").getByRole("checkbox")).toBeChecked();
    await expect(conversao.getByTestId("cargo-individual")).toHaveValue("Profissional");
    await expect(conversao.getByRole("button", { name: "Confirmar conversão" })).toBeDisabled();
    await expect(conversao.getByTestId("diferencas-individuais")).toHaveText("Nenhuma permissão muda.");
    await semRolagemHorizontal(page, "5-dono-conversao");
    await conversao.getByLabel(/Conferi o que vale hoje/).check();
    await conversao.getByRole("button", { name: "Confirmar conversão" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(cartaoBruno.getByTestId("modelo-individual")).toBeVisible();
    await expect(cartaoBruno.getByTestId("cargo-acesso")).toHaveText("Profissional");
    const [bruno] = (
      await db.query(
        `SELECT m.id, m.access_model, m.professional_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.username = $1`,
        [`bruno@${marca}`],
      )
    ).rows;
    expect(bruno).toMatchObject({ access_model: "INDIVIDUAL", professional_id: brunoProfId });
    // A rota antiga não devolve um acesso individual ao modelo anterior.
    const volta = await page.request.put(`${base}/team/members/${bruno.id}/permissions`, {
      data: { expectedGranted: [], granted: [] },
    });
    expect(volta.status()).toBe(409);
    expect(((await volta.json()) as { code: string }).code).toBe("PERMISSOES_NO_MODELO_NOVO");
    const [depois] = (await db.query(`SELECT access_model FROM memberships WHERE id = $1`, [bruno.id])).rows;
    expect(depois.access_model).toBe("INDIVIDUAL");
  } finally {
    try {
      if (estabelecimento) {
        await db.query("UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = $1 AND role = 'GERENTE' AND status = 'ACTIVE'", [estabelecimento]);
      }
    } finally {
      await db.end();
    }
  }
});
