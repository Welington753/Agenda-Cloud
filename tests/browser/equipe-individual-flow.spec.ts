// "Equipe e acessos" com PERMISSÕES INDIVIDUAIS, de ponta a ponta, pela tela,
// contra o backend real e o PostgreSQL DESCARTÁVEL
// (docs/plans/permissoes-individuais.md, etapa 3, bloco 3).
//
// 1. O dono cria o acesso de Carla (cargo livre "Caixa", sem profissional da
//    Agenda) com login e a senha que ele escolhe, marcando na matriz: busca,
//    dependência trazida junto e travada, sugestão que não se marca sozinha,
//    própria agenda bloqueada sem profissional. O vínculo nasce INDIVIDUAL,
//    com as linhas exatamente iguais ao conjunto marcado.
// 2. Carla entra com a senha, sem troca obrigatória: o menu mostra só o que foi
//    concedido; páginas não concedidas pelo endereço levam para fora delas; a
//    API recusa o resto.
// 3. O dono retira o estoque e troca o cargo: a tela mostra o que sai; a
//    retirada vale na próxima requisição de Carla, com a sessão aberta.
// 4. Versão esperada: outra tela muda o acesso enquanto o dono edita; salvar
//    recebe a recusa e nada é gravado.
// 5. Conversão: um acesso do modelo anterior (perfil Profissional) mostra o
//    que vale hoje e só passa para as permissões individuais com a confirmação
//    explícita do dono.
// 6. Sem rolagem horizontal em 1280, 390 e 360 px, claro e escuro.
//
// Invocação própria (`npm run test:browser:equipe-individual`): 1 aceite de
// convite e 1 login.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-individual-1";
const SENHA_CARLA = "senha-da-carla-caixa-1";
const SENHA_BRUNO = "senha-do-bruno-legado-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);

async function semRolagemHorizontal(page: Page) {
  for (const tema of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: tema });
    for (const width of [1280, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tema} ${width}`).toBe(true);
    }
  }
  await page.screenshot({ path: test.info().outputPath("tela-dark-360.png"), fullPage: true });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 844 });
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

async function novaPagina(browser: Browser) {
  const contexto = await browser.newContext();
  return { contexto, page: await contexto.newPage() };
}

test("dono cria acesso individual com cargo livre; funcionária vê e faz só o concedido; edição, versão e conversão", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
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
    const prof = await page.request.post(`${API_DE_TESTE}/tenants/${tenantId}/professionals`, { data: { name: "Bruno Reis", serviceIds: [] } });
    expect(prof.status(), await prof.text()).toBe(201);
    const brunoProfId = ((await prof.json()) as { professional: { id: string } }).professional.id;

    // ---------------------------------------- 1. o dono cria o acesso de Carla
    await page.goto("/conta/configuracoes/equipe");
    await expect(main.getByRole("heading", { name: "Equipe e acessos" })).toBeVisible();
    await main.getByRole("button", { name: "Criar acesso com permissões individuais" }).click();
    const form = page.getByTestId("criar-acesso-individual");
    await form.getByLabel("Nome da pessoa").fill("Carla Souza");
    await form.getByTestId("cargo-individual").fill("Caixa");
    await form.getByLabel("Login").fill(loginCarla);
    await form.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
    await form.getByLabel("Confirmar senha").fill(SENHA_CARLA);

    const caixa = (permissao: string) => form.getByTestId(`individual-${permissao}`).getByRole("checkbox");
    // Sem profissional ligado, a própria agenda fica bloqueada, com o motivo.
    await expect(caixa("ATENDIMENTO_PROPRIO_VER")).toBeDisabled();
    await expect(form.getByTestId("individual-ATENDIMENTO_PROPRIO_VER")).toContainText("Exige um profissional da Agenda");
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
    await semRolagemHorizontal(page);

    await form.getByRole("button", { name: "Criar acesso" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(page.getByTestId("acesso-criado-usuario")).toHaveText(loginCarla);
    await page.getByTestId("acesso-individual-criado").getByRole("button", { name: "Concluir" }).click();

    const cartaoCarla = page.getByTestId("acesso-equipe").filter({ hasText: "Carla Souza" });
    await expect(cartaoCarla.getByTestId("cargo-acesso")).toHaveText("Caixa");
    await expect(cartaoCarla.getByTestId("modelo-individual")).toBeVisible();
    await expect(cartaoCarla.getByTestId("permissoes-efetivas")).toContainText("Lançar entradas e saídas");
    await expect(page.getByTestId("vagas-equipe")).toHaveText("1 de 5 acessos utilizados");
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

    // ------------------------------------------------- 2. Carla entra
    const c = await novaPagina(browser);
    const cp = c.page;
    try {
      await cp.goto("/login");
      await cp.getByLabel("E-mail ou login").fill(loginCarla);
      await cp.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
      await cp.getByRole("button", { name: "Entrar" }).click();
      await expect(cp).toHaveURL(/\/conta\/vendas/);
      const nav = cp.getByRole("navigation", { name: "Áreas da conta" });
      await expect(nav.getByRole("link")).toHaveText([
        "Vendas",
        "Produtos",
        "Categorias",
        "Movimentações",
        "Conferência de estoque",
        "Configurações",
      ]);
      await semRolagemHorizontal(cp);
      for (const caminho of ["/conta/clientes", "/conta/agendamentos", "/conta/configuracoes/equipe", "/conta/visao-geral"]) {
        await cp.goto(caminho);
        await expect(cp, caminho).not.toHaveURL(new RegExp(`${caminho}$`));
      }
      const api = cp.request;
      const base = `${API_DE_TESTE}/tenants/${tenantId}`;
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

      // ------------------------- 3. o dono retira o estoque e troca o cargo
      await cartaoCarla.getByRole("button", { name: "Editar acesso" }).click();
      const edicao = cartaoCarla.getByTestId("editar-acesso-individual");
      await edicao.getByTestId("cargo-individual").fill("Caixa e vendas");
      await edicao.getByTestId("individual-ESTOQUE_MOVIMENTAR").getByRole("checkbox").uncheck();
      await edicao.getByTestId("individual-ESTOQUE_VISUALIZAR").getByRole("checkbox").uncheck();
      await expect(edicao.getByTestId("diferencas-individuais")).toContainText("Deixa de poder: ver estoque; lançar entradas e saídas");
      await edicao.getByRole("button", { name: "Salvar acesso" }).click();
      await confirmarSenhaSePedir(page, SENHA_DONO);
      await expect(cartaoCarla.getByTestId("cargo-acesso")).toHaveText("Caixa e vendas");
      await expect(cartaoCarla.getByTestId("permissoes-efetivas")).not.toContainText("estoque");
      expect(await linhas()).toEqual(["VENDAS_RECEBER:GRANTED", "VENDAS_REGISTRAR:GRANTED"]);
      // Vale na próxima requisição de Carla, com a sessão aberta.
      expect((await api.get(`${base}/stock/products`)).status()).toBe(403);
      expect((await api.get(`${base}/sales/receivable`)).status()).toBe(200);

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
    const legado = await page.request.post(`${API_DE_TESTE}/tenants/${tenantId}/team/staff-accounts`, {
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
    await cartaoBruno.getByRole("button", { name: "Passar para permissões individuais" }).click();
    const conversao = cartaoBruno.getByTestId("converter-acesso");
    await expect(conversao.getByTestId("acesso-de-hoje")).toContainText("Ver a própria agenda; Iniciar os próprios atendimentos");
    await expect(conversao.getByTestId("individual-ATENDIMENTO_PROPRIO_INICIAR").getByRole("checkbox")).toBeChecked();
    await expect(conversao.getByTestId("cargo-individual")).toHaveValue("Profissional");
    await expect(conversao.getByRole("button", { name: "Confirmar conversão" })).toBeDisabled();
    await expect(conversao.getByTestId("diferencas-individuais")).toHaveText("Nenhuma permissão muda.");
    await conversao.getByLabel(/Conferi o que vale hoje/).check();
    await conversao.getByRole("button", { name: "Confirmar conversão" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(cartaoBruno.getByTestId("modelo-individual")).toBeVisible();
    await expect(cartaoBruno.getByTestId("cargo-acesso")).toHaveText("Profissional");
    const [bruno] = (
      await db.query(
        `SELECT m.access_model, m.professional_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.username = $1`,
        [`bruno@${marca}`],
      )
    ).rows;
    expect(bruno).toEqual({ access_model: "INDIVIDUAL", professional_id: brunoProfId });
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
