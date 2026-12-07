// REMOVER OU SUSPENDER UM ACESSO (docs/plans/equipe-acessos-e-plano.md), pela
// tela, contra o backend real e o PostgreSQL DESCARTÁVEL. Dados fictícios.
//
// 1. Dina tem uma venda em espera: a remoção é recusada dizendo qual, com o
//    atalho para as esperas. A dona descarta por lá, e aí a remoção passa.
// 2. Caio tem histórico de caixa e uma espera: a recusa é permanente, sem o
//    atalho. A dona suspende na própria janela.
// 3. Caio estava com o Balcão aberto: a próxima ação dele é recusada e nenhum
//    registro saiu. Com o acesso já suspenso, a recusa não oferece suspender.
// 4. No portal, a mesma recusa aparece na ficha de Caio e na da dona.
// 5. Na ficha da dona, as restrições não oferecem "Retomar esperas de outras
//    pessoas" (a API não aceita); as demais são salvas e retiradas, sem mexer
//    nos ajustes já gravados que a lista não mostra.
//
// As seis chaves do banco, a corrida e o isolamento ficam no db-e2e
// (backend/test/remover-acesso-postgres.db-e2e-spec.ts).
// Invocação própria (`npm run test:browser:remover-acesso`): 2 aceites de
// convite e 2 logins.
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONA = "senha-da-dona-remover-1";
const SENHA_ADMIN = "senha-do-admin-remover-1";
const SENHA_DINA = "senha-da-dina-remover-1";
const SENHA_CAIO = "senha-do-caio-remover-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");

async function confirmarSenhaSePedir(page: Page, senha: string) {
  const apareceu = await page
    .getByTestId("confirmar-senha")
    .waitFor({ state: "visible", timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (!apareceu) return;
  await page.getByLabel("Sua senha", { exact: true }).fill(senha);
  await page.getByRole("button", { name: "Confirmar", exact: true }).click();
}

test("remover acesso: recusa com esperas ou histórico de caixa, suspensão com a sessão aberta e portal", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const marca = `rem-${id()}`;
  const db = await conectarBancoDeTeste();
  let estabelecimento: string | undefined;
  let contaAdmin: string | undefined;
  const ctxDina = await browser.newContext();
  const ctxCaio = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxAdmin = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    // ------------------------------------------------------------- cenário
    const dona = await criarContaDeTeste(page.request, {
      ownerName: "Dona Fictícia", businessName: `${marca} Loja`, email: `${marca}-dona@example.test`, password: SENHA_DONA,
    });
    const tenantId = dona.tenant.id;
    estabelecimento = tenantId;
    for (const recurso of ["feat_estoque", "feat_vendas"]) {
      await db.query(
        `INSERT INTO tenant_feature_overrides (id, tenant_id, feature_id, enabled) VALUES ($1, $2, $3, true)
         ON CONFLICT (tenant_id, feature_id) DO UPDATE SET enabled = true`,
        [id(), tenantId, recurso],
      );
    }
    await db.query(`UPDATE tenants SET cash_control_enabled_at = now(), cash_control_enabled_by_user_id = $2, cash_control_request_key = $3 WHERE id = $1`, [
      tenantId, dona.user.id, chave(),
    ]);
    const base = `${API_DE_TESTE}/tenants/${tenantId}`;
    expect((await page.request.post(`${API_DE_TESTE}/platform/reauth`, { data: { password: SENHA_DONA } })).ok()).toBe(true);
    const criar = async (nome: string, password: string, granted: string[]) => {
      const r = await page.request.post(`${base}/team/individual-accounts`, {
        data: { requestKey: chave(), name: nome, username: `${nome.toLowerCase()}@${marca}`, password, jobTitle: null, professionalId: null, granted },
      });
      expect(r.ok(), await r.text()).toBe(true);
      return (await r.json()) as { membershipId: string; userId: string };
    };
    await criar("Dina", SENHA_DINA, ["VENDAS_REGISTRAR", "VENDAS_DIGITAR"]);
    const doCaio = await criar("Caio", SENHA_CAIO, ["VENDAS_REGISTRAR", "VENDAS_DIGITAR", "CAIXA_ABRIR", "CAIXA_FECHAR"]);
    const entrar = async (p: Page, nome: string, senha: string) => {
      await p.goto("/login");
      await p.getByLabel("E-mail ou login").fill(`${nome}@${marca}`);
      await p.getByLabel("Senha", { exact: true }).fill(senha);
      await p.getByRole("button", { name: "Entrar" }).click();
      await expect(p).toHaveURL(/\/conta\//);
    };
    const guardar = async (ctx: typeof ctxDina) => {
      const r = await ctx.request.post(`${base}/sales/drafts`, {
        data: { requestKey: chave(), kind: "DIGITADA", consumerId: null, description: "Conserto", amountCents: 4200 },
      });
      expect(r.ok(), await r.text()).toBe(true);
      return ((await r.json()) as { draft: { number: number } }).draft.number;
    };
    await entrar(await ctxDina.newPage(), "dina", SENHA_DINA);
    const caio = await ctxCaio.newPage();
    await entrar(caio, "caio", SENHA_CAIO);
    const daDina = await guardar(ctxDina);
    const esperaDoCaio = await guardar(ctxCaio);
    expect((await ctxCaio.request.post(`${base}/cash-sessions`, { data: { requestKey: chave(), openingCents: 1000 } })).ok()).toBe(true);
    const guardados = async () =>
      (
        await db.query(
          `SELECT (SELECT count(*) FROM sale_drafts WHERE created_by_membership_id = $1)::int AS esperas,
                  (SELECT count(*) FROM cash_sessions WHERE membership_id = $1)::int AS caixas,
                  (SELECT count(*) FROM membership_permission_overrides WHERE membership_id = $1)::int AS permissoes,
                  (SELECT count(*) FROM memberships WHERE id = $1)::int AS vinculos`,
          [doCaio.membershipId],
        )
      ).rows[0] as unknown;
    const antes = await guardados();

    // --------------------------------------- 1. espera que a dona resolve
    const cartao = (nome: string) => page.getByTestId("acesso-equipe").filter({ hasText: `${nome.toLowerCase()}@${marca}` });
    const janela = page.getByRole("dialog");
    const recusa = page.getByTestId("recusa-da-remocao");
    const pedirRemocao = async (nome: string) => {
      await cartao(nome).getByRole("button", { name: "Remover acesso" }).click();
      await expect(janela).toContainText("não pode ser removido, só suspenso");
      await janela.getByRole("button", { name: "Remover acesso" }).click();
    };
    await page.goto("/conta/configuracoes/equipe");
    await pedirRemocao("Dina");
    await expect(recusa).toContainText(`há 1 venda em espera guardada ou alterada por esta pessoa (nº ${daDina})`);
    await expect(janela.getByRole("button", { name: "Suspender acesso" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("recusa-esperas.png") });
    await janela.getByTestId("ver-esperas-do-acesso").click();
    await expect(page).toHaveURL(/\/conta\/balcao/);
    const item = page.getByTestId("espera-item").filter({ hasText: `Espera ${daDina}` });
    await item.getByTestId("descartar-espera").click();
    await item.getByTestId("confirmar-descartar-espera").click();
    await expect(item).toHaveCount(0);
    await page.goto("/conta/configuracoes/equipe");
    await pedirRemocao("Dina");
    await expect(cartao("Dina")).toHaveCount(0);
    await expect(cartao("Caio")).toBeVisible();

    // --------------------------- 2. histórico permanente, no celular
    await caio.goto("/conta/balcao");
    await expect(caio.getByTestId("abrir-esperas")).toBeVisible();
    await page.setViewportSize({ width: 360, height: 800 });
    await pedirRemocao("Caio");
    await expect(recusa).toContainText("histórico de caixa, que fica guardado para sempre");
    await expect(recusa).toContainText("Concluir ou descartar as vendas em espera não muda isso.");
    await expect(page.getByTestId("ver-esperas-do-acesso")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath("recusa-historico-celular.png") });
    await janela.getByRole("button", { name: "Suspender acesso" }).click();
    await expect(cartao("Caio").getByTestId("situacao-acesso")).toHaveText("Acesso suspenso");

    // ------------------------ 3. a sessão que já estava aberta, e os dados
    expect((await ctxCaio.request.get(`${base}/sales/drafts`)).status()).toBe(403);
    expect((await ctxCaio.request.get(`${base}/cash-sessions/current`)).status()).toBe(403);
    await caio.reload();
    await expect(caio).toHaveURL(/\/conta\/configuracoes$/);
    await expect(caio.getByRole("main")).toContainText("não tem acesso ativo a um estabelecimento");
    expect(await guardados()).toEqual(antes);
    await page.setViewportSize({ width: 1280, height: 800 });
    await pedirRemocao("Caio");
    await expect(recusa).toContainText("O acesso já está suspenso");
    await expect(janela.getByRole("button", { name: "Suspender acesso" })).toHaveCount(0);
    await janela.getByRole("button", { name: "Fechar" }).last().click();
    await page.goto("/conta/balcao?esperas=1");
    await expect(page.getByTestId("espera-item").filter({ hasText: `Espera ${esperaDoCaio}` }).getByTestId("retomar-espera")).toBeVisible();

    // ------------------------------------------------------- 4. portal
    expect((await page.request.post(`${base}/cash-sessions`, { data: { requestKey: chave(), openingCents: 0 } })).ok()).toBe(true);
    const admin = await criarContaDeTeste(ctxAdmin.request, {
      ownerName: "Admin Fictícia", businessName: `${marca} Descartável`, email: `${marca}-admin@example.test`, password: SENHA_ADMIN,
    });
    contaAdmin = admin.user.id;
    await db.query("DELETE FROM memberships WHERE user_id = $1", [contaAdmin]);
    await db.query("UPDATE users SET platform_role = 'MASTER_OWNER' WHERE id = $1", [contaAdmin]);
    const portal = await ctxAdmin.newPage();
    for (const [userId, texto] of [
      [doCaio.userId, "O acesso já está suspenso"],
      [dona.user.id, "bloqueie a conta: isso vale para todos os estabelecimentos dela"],
    ]) {
      await portal.goto(`/portal/usuarios/${userId}`);
      const vinculo = portal.getByTestId("vinculo");
      await vinculo.getByRole("button", { name: "Desvincular" }).click();
      await portal.getByRole("dialog").getByRole("button", { name: "Desvincular" }).click();
      await confirmarSenhaSePedir(portal, SENHA_ADMIN);
      await expect(vinculo.getByRole("alert")).toContainText("histórico de caixa");
      await expect(vinculo.getByRole("alert")).toContainText(texto);
    }
    expect(await guardados()).toEqual(antes);

    // ---------------------------------------- 5. restrições da dona no portal
    const ajustes = async () =>
      (
        await db.query(
          `SELECT o.permission::text AS permission FROM membership_permission_overrides o JOIN memberships m ON m.id = o.membership_id
            WHERE o.tenant_id = $1 AND m.user_id = $2 AND o.mode = 'DENIED' ORDER BY 1`,
          [tenantId, dona.user.id],
        )
      ).rows.map((l: { permission: string }) => l.permission);
    const jaGravados = ["COMISSOES_VISUALIZAR", "VENDAS_ESPERA_OUTRAS"];
    for (const permissao of jaGravados) {
      await db.query(
        `INSERT INTO membership_permission_overrides (id, tenant_id, membership_id, permission, mode)
         SELECT $1, tenant_id, id, $4::permission, 'DENIED' FROM memberships WHERE tenant_id = $2 AND user_id = $3`,
        [id(), tenantId, dona.user.id, permissao],
      );
    }
    await portal.reload();
    const daDona = portal.getByTestId("vinculo");
    const cancelar = daDona.getByLabel("Bloquear: Cancelar vendas");
    await expect(cancelar).not.toBeChecked();
    await expect(daDona.getByLabel(/esperas de outras pessoas/i)).toHaveCount(0);
    await expect(daDona).toContainText("Ajustes antigos sem efeito nas rotas: DENIED:VENDAS_ESPERA_OUTRAS.");
    for (const bloquear of [true, false]) {
      await cancelar.setChecked(bloquear);
      await daDona.getByRole("button", { name: "Salvar restrições" }).click();
      await portal.getByRole("dialog").getByRole("button", { name: "Salvar", exact: true }).click();
      await confirmarSenhaSePedir(portal, SENHA_ADMIN);
      await expect.poll(ajustes).toEqual([...jaGravados, ...(bloquear ? ["VENDAS_CANCELAR"] : [])].sort());
      await portal.reload();
      await expect(cancelar).toBeChecked({ checked: bloquear });
    }
  } finally {
    try {
      // Acesso individual tem papel interno GERENTE: suspende os deste
      // estabelecimento (levantamento de `pilot-team-manager-check`).
      if (estabelecimento) {
        await db.query("UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = $1 AND role = 'GERENTE' AND status = 'ACTIVE'", [estabelecimento]);
      }
      if (contaAdmin) await db.query("UPDATE users SET platform_role = NULL WHERE id = $1", [contaAdmin]);
    } finally {
      await Promise.all([ctxDina.close(), ctxCaio.close(), ctxAdmin.close()]);
      await db.end();
    }
  }
});
