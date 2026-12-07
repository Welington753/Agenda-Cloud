// COMISSÕES DE TODOS DELEGADAS (docs/plans/delegacoes-administrativas.md,
// etapa A), pela tela, contra o backend real e o PostgreSQL DESCARTÁVEL.
// Dados fictícios.
//
// 1. A dona cria o acesso de Carla em Equipe e acessos: "Consultar as
//    comissões de todos" traz a agenda, os profissionais e os recebimentos,
//    travados; "Configurar comissões" não vem junto.
// 2. Carla entra, acha Comissões no menu e vê o relatório de todos. Nenhuma
//    tela oferece configurar, e a API recusa.
// 3. A dona concede também configurar. Na sessão já aberta, Carla muda a regra
//    de Ana pela tela; o apurado continua igual.
//    Profissionais e Serviços, que vêm junto, só consultam.
// 4. A dona retira configurar com a tela de regras aberta e preenchida: salvar,
//    sem recarregar, é recusado pela API e nada é gravado.
// 5. A dona retira a consulta com o relatório aberto: o próximo pedido da mesma
//    tela é recusado, os valores saem e a página deixa de abrir.
//
// Todas as rotas, dependências, adicional, próprias comissões e isolamento:
// backend/test/delegar-comissoes-postgres.db-e2e-spec.ts.
// Invocação própria (`npm run test:browser:delegar-comissoes`): 1 aceite de
// convite e 1 login.
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONA = "senha-da-dona-delegar-1";
const SENHA_CARLA = "senha-da-carla-delegar-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);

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

/** Sem rolagem horizontal no computador e no celular; guarda as duas telas. */
async function conferirLarguras(page: Page, nome: string) {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${nome} ${width}`).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${nome}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 844 });
}

test("a dona delega as comissões: consultar, configurar e retirar com a sessão aberta", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const marca = `delcom-${id()}`;
  const db = await conectarBancoDeTeste();
  const ctxCarla = await browser.newContext({ viewport: { width: 1280, height: 844 } });
  let estabelecimento: string | undefined;
  try {
    // ------------------------------------------------------------- cenário
    const dona = await criarContaDeTeste(page.request, {
      ownerName: "Dona Fictícia", businessName: `${marca} Estúdio`, email: `${marca}-dona@example.test`, password: SENHA_DONA,
    });
    const tenantId = dona.tenant.id;
    estabelecimento = tenantId;
    await db.query(`UPDATE tenants SET plan_id = (SELECT id FROM plans WHERE code = 'equipe') WHERE id = $1`, [tenantId]);
    const base = `${API_DE_TESTE}/tenants/${tenantId}`;
    const servico = await page.request.post(`${base}/services`, { data: { name: "Corte", durationMinutes: 30, priceCents: 5000 } });
    expect(servico.status()).toBe(201);
    const corte = ((await servico.json()) as { service: { id: string } }).service.id;
    const consumidor = id();
    await db.query(
      `INSERT INTO consumers (id, tenant_id, name, whatsapp, whatsapp_normalized) VALUES ($1, $2, 'Cliente Fiel', '(11) 98888-1111', '5511988881111')`,
      [consumidor, tenantId],
    );
    // Um atendimento concluído de cada profissional, pela rota real.
    const comeco = new Date(Math.floor((Date.now() - 2 * 3_600_000) / 60_000) * 60_000);
    const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(comeco);
    const profissional = async (name: string, value: number) => {
      const r = await page.request.post(`${base}/professionals`, { data: { name, serviceIds: [corte] } });
      expect(r.status(), await r.text()).toBe(201);
      const professionalId = ((await r.json()) as { professional: { id: string } }).professional.id;
      const regra = await page.request.put(`${base}/commissions/settings/${professionalId}`, {
        data: { receivesCommission: true, defaultRule: { kind: "PERCENTAGE", value } },
      });
      expect(regra.ok(), await regra.text()).toBe(true);
      const reserva = id();
      await db.query(
        `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot,
            professional_id, start_at, end_at, status)
         VALUES ($1, $2, $3, $4, 'Cliente Fiel', '(11) 98888-1111', $5, $6, $7, 'IN_PROGRESS')`,
        [reserva, tenantId, dona.unit.id, consumidor, professionalId, comeco, new Date(comeco.getTime() + 30 * 60_000)],
      );
      await db.query(
        `INSERT INTO appointment_items (id, tenant_id, appointment_id, service_id, duration_minutes_snapshot, price_cents_snapshot, position)
         VALUES ($1, $2, $3, $4, 30, 5000, 0)`,
        [id(), tenantId, reserva, corte],
      );
      const concluir = await page.request.post(`${base}/appointments/${reserva}/complete`, { data: { expectedStartAt: comeco.toISOString() } });
      expect(concluir.status(), await concluir.text()).toBe(201);
      return professionalId;
    };
    const ana = await profissional("Ana Lima", 4000);
    await profissional("Bia Reis", 1000);
    const apuradas = async () =>
      (await db.query(`SELECT row_to_json(e)::text AS l FROM commission_entries e WHERE tenant_id = $1 ORDER BY id`, [tenantId])).rows;
    const antes = await apuradas();
    expect(antes).toHaveLength(2);

    // ------------------------------------------- 1. a dona concede a consulta
    await page.goto("/conta/configuracoes/equipe");
    await page.getByRole("main").getByRole("button", { name: "Criar acesso", exact: true }).click();
    const form = page.getByTestId("criar-acesso-individual");
    await form.getByLabel("Nome da pessoa").fill("Carla Souza");
    await form.getByTestId("cargo-individual").fill("Financeiro");
    await form.getByLabel("Login").fill(`carla@${marca}`);
    await form.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
    await form.getByLabel("Confirmar senha").fill(SENHA_CARLA);
    const item = (permissao: string) => form.getByTestId(`individual-${permissao}`);
    const exigidas = ["AGENDA_VISUALIZAR", "PROFISSIONAIS_VISUALIZAR", "RECEBIMENTOS_VISUALIZAR"];
    for (const p of [...exigidas, "COMISSOES_VISUALIZAR", "COMISSOES_GERENCIAR"]) await expect(item(p).getByRole("checkbox")).not.toBeChecked();
    await expect(form.getByTestId("individual-area-COMISSOES")).toContainText("Inclui:");
    await item("COMISSOES_VISUALIZAR").getByRole("checkbox").check();
    for (const p of exigidas) {
      await expect(item(p).getByRole("checkbox")).toBeChecked();
      await expect(item(p).getByRole("checkbox")).toBeDisabled();
      await expect(item(p)).toContainText(/Necessária para:.*consultar as comissões de todos/);
    }
    await expect(item("COMISSOES_GERENCIAR").getByRole("checkbox")).not.toBeChecked();
    await expect(form.getByTestId("resumo-individual")).toContainText("Comissões: consultar as comissões de todos");
    await conferirLarguras(page, "1-conceder-consulta");
    await form.getByRole("button", { name: "Criar acesso" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONA);
    await page.getByTestId("acesso-individual-criado").getByRole("button", { name: "Concluir" }).click();

    // ------------------------------------------- 2. Carla só consulta
    const carla = await ctxCarla.newPage();
    await carla.goto("/login");
    await carla.getByLabel("E-mail ou login").fill(`carla@${marca}`);
    await carla.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
    await carla.getByRole("button", { name: "Entrar" }).click();
    await expect(carla).toHaveURL(/\/conta\//);
    const menu = carla.getByRole("navigation", { name: "Áreas da conta" });
    await menu.getByRole("link", { name: "Comissões", exact: true }).click();
    await expect(carla).toHaveURL(/\/conta\/comissoes$/);
    await expect(carla.getByRole("link", { name: "Voltar ao Início" })).toBeVisible();
    const relatorio = `/conta/comissoes?de=${dia}&ate=${dia}`;
    await carla.goto(relatorio);
    // 40% e 10% de R$ 50.
    await expect(carla.getByTestId("total-apurado-valor")).toHaveText(/R\$\s25,00/);
    await expect(carla.getByTestId("comissoes-por-profissional")).toContainText("Ana Lima");
    await expect(carla.getByTestId("comissoes-por-profissional")).toContainText("Bia Reis");
    await conferirLarguras(carla, "2-relatorio-da-funcionaria");
    await carla.goto("/conta/configuracoes/profissionais");
    await expect(carla.getByRole("article", { name: "Ana Lima" })).toBeVisible();
    await expect(carla.getByRole("link", { name: /Comiss(ão|ões) (de|em)/ })).toHaveCount(0);
    const mudar = () =>
      ctxCarla.request.put(`${base}/commissions/settings/${ana}`, { data: { receivesCommission: true, defaultRule: { kind: "PERCENTAGE", value: 9000 } } });
    expect((await mudar()).status()).toBe(403);

    // ------------------------------------------- 3. a dona concede configurar
    const cartao = page.getByTestId("acesso-equipe").filter({ hasText: "Carla Souza" });
    const edicao = cartao.getByTestId("editar-acesso-individual");
    const marcar = (permissao: string) => edicao.getByTestId(`individual-${permissao}`).getByRole("checkbox");
    const salvar = async () => {
      await edicao.getByRole("button", { name: "Salvar acesso" }).click();
      await confirmarSenhaSePedir(page, SENHA_DONA);
      await expect(edicao).toHaveCount(0);
    };
    await cartao.getByRole("button", { name: "Editar acesso" }).click();
    await marcar("COMISSOES_GERENCIAR").check();
    await expect(marcar("COMISSOES_VISUALIZAR")).toBeDisabled();
    await expect(edicao.getByTestId("individual-COMISSOES_VISUALIZAR")).toContainText("Necessária para: configurar comissões");
    await expect(marcar("SERVICOS_VISUALIZAR")).toBeChecked();
    await salvar();
    await expect(cartao.getByTestId("permissoes-efetivas")).toContainText("Configurar comissões");

    await carla.reload();
    await carla.getByRole("link", { name: "Comissões de Ana Lima" }).click();
    await expect(carla).toHaveURL(new RegExp(`/conta/configuracoes/profissionais/${ana}/comissoes$`));
    const configuracao = carla.getByTestId("configuracao-comissao");
    await configuracao.getByLabel("Regra geral").selectOption({ label: "Valor fixo por serviço realizado" });
    await configuracao.getByLabel("Valor por serviço (R$)").fill("7");
    await configuracao.getByRole("button", { name: "Salvar comissão do profissional" }).click();
    await expect(carla.getByTestId("regra-de-comissao").filter({ hasText: "Corte" }).getByTestId("regra-atual")).toHaveText(/Regra geral · R\$\s7,00 fixo/);
    await conferirLarguras(carla, "3-funcionaria-configura");
    expect(await apuradas()).toEqual(antes);
    // As consultas que vêm junto não cadastram nem editam.
    for (const [endereco, item] of [["profissionais", "Ana Lima"], ["servicos", "Corte"]]) {
      await carla.goto(`/conta/configuracoes/${endereco}`);
      await expect(carla.getByRole("main").getByText(item, { exact: true }).first()).toBeVisible();
      await expect(carla.getByRole("main").getByRole("button", { name: /novo|nova|adicionar|cadastrar|editar|desativar|reativar/i })).toHaveCount(0);
    }

    // ------------- 4. retirada de configurar, com a tela de regras preenchida
    const regras = async () =>
      (await db.query(`SELECT row_to_json(s)::text AS l FROM professional_commission_settings s WHERE tenant_id = $1 ORDER BY professional_id`, [tenantId])).rows;
    const gravadas = await regras();
    await carla.goto(`/conta/configuracoes/profissionais/${ana}/comissoes`);
    await configuracao.getByLabel("Valor por serviço (R$)").fill("45");
    await cartao.getByRole("button", { name: "Editar acesso" }).click();
    await marcar("COMISSOES_GERENCIAR").uncheck();
    await salvar();
    const recusa = carla.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith(`/commissions/settings/${ana}`));
    await configuracao.getByRole("button", { name: "Salvar comissão do profissional" }).click();
    expect((await recusa).status()).toBe(403);
    await expect(configuracao.getByRole("alert")).toContainText("Você não tem permissão para configurar as comissões");
    expect(await regras()).toEqual(gravadas);

    // ------------- 5. retirada da consulta, com o relatório aberto na tela
    await carla.goto(relatorio);
    await expect(carla.getByTestId("total-apurado-valor")).toHaveText(/R\$\s25,00/);
    await cartao.getByRole("button", { name: "Editar acesso" }).click();
    await marcar("COMISSOES_VISUALIZAR").uncheck();
    await expect(edicao.getByTestId("diferencas-individuais")).toContainText("consultar as comissões de todos");
    await salvar();
    // Pedido da própria tela aberta, sem recarregar a página.
    const negada = carla.waitForResponse((r) => r.request().method() === "GET" && /\/commissions\?/.test(r.url()));
    await carla.getByRole("button", { name: "Atualizar" }).click();
    expect((await negada).status()).toBe(403);
    await expect(carla.getByTestId("total-apurado-valor")).toHaveCount(0);
    await expect(carla.getByTestId("atendimento-apurado")).toHaveCount(0);
    expect((await ctxCarla.request.get(`${base}/commissions`)).status()).toBe(403);
    expect((await mudar()).status()).toBe(403);
    await carla.goto("/conta/comissoes");
    await expect(carla).not.toHaveURL(/\/conta\/comissoes/);
    await expect(menu.getByRole("link", { name: "Agenda", exact: true })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Comissões", exact: true })).toHaveCount(0);
    expect(await apuradas()).toEqual(antes);
  } finally {
    try {
      // Acesso individual tem papel interno GERENTE: suspende os deste
      // estabelecimento (levantamento de `pilot-team-manager-check`).
      if (estabelecimento) {
        await db.query("UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = $1 AND role = 'GERENTE' AND status = 'ACTIVE'", [estabelecimento]);
      }
    } finally {
      await ctxCarla.close();
      await db.end();
    }
  }
});
