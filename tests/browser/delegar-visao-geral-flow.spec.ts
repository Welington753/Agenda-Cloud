// VISÃO GERAL DELEGADA (docs/plans/delegacoes-administrativas.md, etapa B),
// pela tela, contra o backend real e o PostgreSQL DESCARTÁVEL. Dados fictícios.
//
// 1. A dona cria o acesso de Carla em Equipe e acessos só com "Ver a Visão
//    geral": nenhuma outra permissão é marcada junto.
// 2. Carla entra: a página abre sem número nenhum (nem zero) e diz o que está
//    fora do acesso dela. Nada de plano, link público nem atalhos da agenda.
// 3. A dona concede a agenda com a página aberta: "Atualizar" traz os
//    atendimentos. Depois, as solicitações e os recebimentos. Plano e vagas
//    nunca vêm.
// 4. A dona retira os recebimentos com a página aberta: "Atualizar" tira os
//    valores da tela e da resposta.
// 5. A dona retira a Visão geral com a página aberta: o pedido é recusado, os
//    números saem e a página deixa de abrir; a agenda continua.
//
// Todas as combinações, recursos do plano, modelo anterior e isolamento:
// backend/test/delegar-visao-geral-postgres.db-e2e-spec.ts. A Visão geral do
// dono: visao-geral-flow.spec.ts.
// Invocação própria (`npm run test:browser:delegar-visao-geral`): 1 aceite de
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

test("a dona delega a Visão geral: só o que a pessoa já consulta, e retirada com a sessão aberta", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const marca = `delvis-${id()}`;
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
    const prof = await page.request.post(`${base}/professionals`, { data: { name: "Ana Lima", serviceIds: [corte] } });
    expect(prof.status(), await prof.text()).toBe(201);
    const ana = ((await prof.json()) as { professional: { id: string } }).professional.id;
    const reserva = async (cliente: string, fone: string, status: string, horas: number) => {
      const [consumidor, agendamento] = [id(), id()];
      const inicio = new Date(Math.floor((Date.now() + horas * 3_600_000) / 60_000) * 60_000);
      await db.query(`INSERT INTO consumers (id, tenant_id, name, whatsapp, whatsapp_normalized) VALUES ($1, $2, $3, $4, $5)`, [consumidor, tenantId, cliente, fone, `55${fone}`]);
      await db.query(
        `INSERT INTO appointments (id, tenant_id, unit_id, consumer_id, consumer_name_snapshot, consumer_whatsapp_snapshot,
            professional_id, start_at, end_at, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::appointment_status)`,
        [agendamento, tenantId, dona.unit.id, consumidor, cliente, fone, ana, inicio, new Date(inicio.getTime() + 30 * 60_000), status],
      );
      await db.query(
        `INSERT INTO appointment_items (id, tenant_id, appointment_id, service_id, duration_minutes_snapshot, price_cents_snapshot, position)
         VALUES ($1, $2, $3, $4, 30, 5000, 0)`,
        [id(), tenantId, agendamento, corte],
      );
      return agendamento;
    };
    const concluido = await reserva("Cliente Atendida", "11988881111", "COMPLETED", -2);
    await reserva("Cliente Confirmada", "11988882222", "CONFIRMED", 24);
    await reserva("Cliente Pedido", "11988883333", "PENDING", 48);
    // Recebido hoje: entra em "Este mês" mesmo na virada do mês.
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const pagamento = await page.request.post(`${base}/payments`, {
      data: { requestKey: `chave-${id()}${id()}`, appointmentId: concluido, amountCents: 7350, method: "PIX", receivedOn: hoje },
    });
    expect(pagamento.ok(), await pagamento.text()).toBe(true);

    // --------------------------------- 1. a dona concede só a Visão geral
    await page.goto("/conta/configuracoes/equipe");
    await page.getByRole("main").getByRole("button", { name: "Criar acesso", exact: true }).click();
    const form = page.getByTestId("criar-acesso-individual");
    await form.getByLabel("Nome da pessoa").fill("Carla Souza");
    await form.getByTestId("cargo-individual").fill("Coordenação");
    await form.getByLabel("Login").fill(`carla@${marca}`);
    await form.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
    await form.getByLabel("Confirmar senha").fill(SENHA_CARLA);
    const itemVisao = form.getByTestId("individual-DASHBOARD_VISUALIZAR");
    await expect(itemVisao.getByRole("checkbox")).not.toBeChecked();
    await itemVisao.getByRole("checkbox").check();
    await expect(form.locator('[data-testid^="individual-"] input[type="checkbox"]:checked')).toHaveCount(
      await itemVisao.locator('input[type="checkbox"]:checked').count(),
    );
    await expect(form.getByTestId("resumo-individual")).toContainText("Visão geral: ver a Visão geral", { ignoreCase: true });
    await conferirLarguras(page, "1-conceder");
    await form.getByRole("button", { name: "Criar acesso" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONA);
    await page.getByTestId("acesso-individual-criado").getByRole("button", { name: "Concluir" }).click();

    // --------------------------------- 2. Carla abre a página sem números
    const carla = await ctxCarla.newPage();
    await carla.goto("/login");
    await carla.getByLabel("E-mail ou login").fill(`carla@${marca}`);
    await carla.getByLabel("Senha", { exact: true }).fill(SENHA_CARLA);
    await carla.getByRole("button", { name: "Entrar" }).click();
    await expect(carla).toHaveURL(/\/conta\/visao-geral$/);
    const menu = carla.getByRole("navigation", { name: "Áreas da conta" });
    await expect(menu.getByRole("link")).toHaveText(["Visão geral", "Configurações"]);
    const fora = carla.getByTestId("fora-do-acesso");
    const numeros = carla.locator('[data-testid^="indicador-"]');
    const soDoDono = async () => {
      await expect(carla.getByTestId("plano-e-uso")).toHaveCount(0);
      await expect(carla.getByTestId("copiar-link")).toHaveCount(0);
      await expect(carla.getByTestId("indicadores-nao-contratados")).toHaveCount(0);
    };
    await expect(fora).toContainText("atendimentos da agenda, solicitações e recebimentos");
    await expect(numeros).toHaveCount(0);
    await expect(carla.getByTestId("sem-proximos")).toHaveCount(0);
    await expect(carla.getByTestId("atalho-agenda")).toHaveCount(0);
    await expect(carla.getByTestId("atalho-novo-agendamento")).toHaveCount(0);
    await soDoDono();
    await conferirLarguras(carla, "2-so-visao-geral");

    // --------------------------------- 3. com a agenda; depois, com o resto
    const cartao = page.getByTestId("acesso-equipe").filter({ hasText: "Carla Souza" });
    const edicao = cartao.getByTestId("editar-acesso-individual");
    const mudar = async (marcar: string[], desmarcar: string[] = []) => {
      await cartao.getByRole("button", { name: "Editar acesso" }).click();
      const caixa = (p: string) => edicao.getByTestId(`individual-${p}`).getByRole("checkbox");
      for (const p of marcar) await caixa(p).check();
      for (const p of desmarcar) await caixa(p).uncheck();
      await edicao.getByRole("button", { name: "Salvar acesso" }).click();
      await confirmarSenhaSePedir(page, SENHA_DONA);
      await expect(edicao).toHaveCount(0);
    };
    /** "Atualizar" da página que já estava aberta, sem recarregar. */
    const atualizar = async () => {
      const resposta = carla.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith("/dashboard"));
      await carla.getByRole("button", { name: "Atualizar" }).click();
      return resposta;
    };
    await mudar(["AGENDA_VISUALIZAR"]);
    const comAgenda = await (await atualizar()).text();
    expect(comAgenda).not.toMatch(/Cents|staffSeats|contracted/);
    await expect(carla.getByTestId("proximo-cliente")).toHaveText(["Cliente Confirmada", "Cliente Pedido"]);
    await expect(carla.getByTestId("atendimentos-por-situacao")).toBeVisible();
    await expect(carla.getByTestId("indicador-solicitacoes-valor")).toHaveCount(0);
    await expect(carla.getByTestId("financeiro")).toHaveCount(0);
    await expect(fora).toContainText("Seu acesso não inclui solicitações e recebimentos");
    await soDoDono();
    await conferirLarguras(carla, "3-com-agenda");

    await mudar(["SOLICITACOES_VISUALIZAR", "RECEBIMENTOS_VISUALIZAR"]);
    await carla.reload();
    await expect(carla.getByTestId("indicador-solicitacoes-valor")).toHaveText("1");
    await expect(carla.getByTestId("indicador-recebido-valor")).toHaveText(/R\$\s73,50/);
    await expect(carla.getByTestId("ver-recebimentos")).toHaveText("Ver recebimentos");
    await expect(carla.getByTestId("atalho-agenda")).toBeVisible();
    await expect(carla.getByTestId("atalho-novo-agendamento")).toHaveCount(0);
    await expect(fora).toHaveCount(0);
    await soDoDono();
    await conferirLarguras(carla, "4-tudo-menos-plano");

    // --------------------------------- 4. retirada só dos recebimentos
    await mudar([], ["RECEBIMENTOS_VISUALIZAR"]);
    expect(await (await atualizar()).text()).not.toMatch(/Cents|7350/);
    await expect(carla.getByTestId("financeiro")).toHaveCount(0);
    await expect(fora).toContainText("Seu acesso não inclui recebimentos");
    await expect(carla.getByTestId("indicador-solicitacoes-valor")).toHaveText("1");

    // --------------------------------- 5. retirada da Visão geral
    await mudar([], ["DASHBOARD_VISUALIZAR"]);
    expect((await atualizar()).status()).toBe(403);
    await expect(carla.getByTestId("visao-geral-sem-permissao")).toContainText("Você não tem permissão para ver a Visão geral");
    await expect(numeros).toHaveCount(0);
    await expect(carla.getByTestId("proximo-atendimento")).toHaveCount(0);
    await carla.goto("/conta/visao-geral");
    await expect(carla).toHaveURL(/\/conta\/agendamentos$/);
    await expect(menu.getByRole("link", { name: "Agenda", exact: true })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Visão geral", exact: true })).toHaveCount(0);

    // A dona continua com tudo.
    await page.goto("/conta/visao-geral");
    await expect(page.getByTestId("indicador-recebido-valor")).toHaveText(/R\$\s73,50/);
    await expect(page.getByTestId("plano-e-uso")).toBeVisible();
    await expect(page.getByTestId("fora-do-acesso")).toHaveCount(0);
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
