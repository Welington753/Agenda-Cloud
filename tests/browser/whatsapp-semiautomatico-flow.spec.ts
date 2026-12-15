// Teste de navegador da central de mensagens da Agenda (etapa 3, envio manual
// pelo WhatsApp do funcionário) — contra o backend real e um PostgreSQL
// descartável.
//
// Prova, com uma conta de dono e um cliente autorizado:
// - o selo e as quatro abas;
// - "Abrir no WhatsApp" reserva a mensagem no servidor e só então leva ao
//   wa.me, com o texto da etapa 3 ("com" antes do estabelecimento);
// - selo do tipo, aviso curto com a explicação a um toque e a contagem da
//   reserva, que anda no navegador sem nenhuma chamada ao servidor;
// - mensagem já aberta: "Reabrir WhatsApp" sempre pede ao servidor, que
//   confere tudo de novo e devolve a MESMA tentativa, sem renovar o prazo
//   (na mesma aba, depois de recarregar e em outra aba); abertura encerrada
//   não reabre;
// - o retorno do WhatsApp no celular (simulado por recarga da página, como
//   quando o navegador descarta a aba): a pergunta "Enviou?" volta da lista do
//   servidor, sem depender de focus/visibilitychange;
// - "Ainda não" devolve a mensagem; "Sim, enviei" a leva para Enviadas como
//   DECLARAÇÃO (o WhatsApp não confirma nada);
// - duas abas da mesma conta: a segunda recebe "você já abriu", e a resposta
//   tardia da primeira não muda a reserva da segunda;
// - reserva expirada (relógio do banco recuado só nesta tentativa): o alerta
//   aparece e só abre de novo quem confirmar que verificou;
// - 320, 360, 390 e 430 px nos quatro temas, sem rolagem lateral.
//
// NENHUMA mensagem real: toda navegação para wa.me / api.whatsapp.com é
// respondida por uma página falsa dentro do navegador do teste.
//
// Orçamento de POST /invites/accept (fixture de contas): 1 de 10. Invocação
// própria (`npm run test:browser:whatsapp-semiautomatico`).
import { criarContaDeTeste as contaPorConvite } from "./support/contas-de-teste";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { WEEKDAY_DA_DATA, instanteLocalDe } from "./data-de-teste";

const BACKEND_URL = "http://localhost:3001";
const SENHA = "senha-da-central-de-mensagens-1";
const COMPUTADOR = { width: 1280, height: 800 };
const CELULAR = { width: 360, height: 780 };
const LARGURAS_DO_CELULAR = [320, 360, 390, 430] as const;
const WHATSAPP = /^https:\/\/(wa\.me|api\.whatsapp\.com)\//;
const TEMAS = ["claro", "escuro", "sistema", "azul"] as const;

/** Consulta direta ao banco descartável: recusa qualquer host fora do loopback. */
async function noBanco<T>(sql: string, valores: unknown[] = []): Promise<T[]> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL ausente: este teste só roda no ambiente descartável.");
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error(`recusado: ${host} não é o banco descartável`);
  const cliente = new Client({ connectionString: url, ssl: { rejectUnauthorized: true } });
  await cliente.connect();
  try {
    return (await cliente.query(sql, valores)).rows as T[];
  } finally {
    await cliente.end();
  }
}

async function api<T>(pagina: Page, caminho: string, method = "GET", body?: unknown) {
  return pagina.evaluate(
    async ({ url, method, body }) => {
      const r = await fetch(url, {
        method,
        credentials: "include",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const texto = await r.text();
      return { status: r.status, corpo: (texto ? JSON.parse(texto) : null) as T };
    },
    { url: `${BACKEND_URL}${caminho}`, method, body },
  );
}

async function semRolagemHorizontal(p: Page) {
  const l = await p.evaluate(() => ({ conteudo: document.documentElement.scrollWidth, janela: window.innerWidth }));
  expect(l.conteudo).toBeLessThanOrEqual(l.janela);
}

async function abrirCentral(p: Page) {
  await p.getByTestId("abrir-central-de-mensagens").click();
  const painel = p.getByTestId("central-de-mensagens");
  await expect(painel).toBeVisible();
  return painel;
}

/** Clica em "Abrir no WhatsApp" e devolve o endereço a que a nova janela foi levada. */
async function abrirNoWhatsapp(context: BrowserContext, acao: () => Promise<void>) {
  const popup = context.waitForEvent("page");
  await acao();
  const janela = await popup;
  await janela.waitForURL(WHATSAPP);
  const url = janela.url();
  await janela.close();
  return url;
}

test("central de mensagens: reserva, retorno, duas abas e reserva expirada", async ({ page, context, request }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(COMPUTADOR);
  await context.route(WHATSAPP, (rota) => rota.fulfill({ contentType: "text/html", body: "<p>WhatsApp (falso, teste)</p>" }));

  const sufixo = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `semiauto-${sufixo}@example.test`;
  const estabelecimento = `Barbearia Teste ${sufixo}`;
  await contaPorConvite(request, { ownerName: "Dona Central", businessName: estabelecimento, email, phone: "11977770002", password: SENHA });
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/conta\/visao-geral$/);

  const me = await api<{ activeContext: { tenantId: string } }>(page, "/auth/me");
  const tenantId = me.corpo.activeContext.tenantId;
  const base = `/tenants/${tenantId}`;
  const servico = await api<{ service: { id: string } }>(page, `${base}/services`, "POST", {
    name: "Corte",
    shortDescription: "",
    priceCents: 5000,
    priceVisible: true,
    durationMinutes: 60,
    bufferAfterMinutes: 0,
    modality: "IN_PERSON",
    activeInPublicBooking: true,
    requiresManualConfirmation: false,
  });
  expect(servico.status).toBe(201);
  const prof = await api<{ professional: { id: string } }>(page, `${base}/professionals`, "POST", {
    name: "Ana Souza",
    serviceIds: [servico.corpo.service.id],
  });
  expect(prof.status).toBe(201);
  expect(
    (
      await api(page, `${base}/professionals/${prof.corpo.professional.id}/schedule`, "PUT", {
        days: [{ weekday: WEEKDAY_DA_DATA, intervals: [{ start: "09:00", end: "12:00" }] }],
      })
    ).status,
  ).toBe(200);
  // Dois clientes autorizados: Bia (reserva, retorno e duas abas) e Caio (reserva expirada).
  for (const [hora, name, whatsapp] of [
    ["09:00", "Bia Souza", "(11) 98765-4321"],
    ["10:00", "Caio Lima", "(11) 98765-1234"],
  ] as const) {
    const reserva = await api<{ appointment: { consumer: { id: string } } }>(page, `${base}/appointments`, "POST", {
      professionalId: prof.corpo.professional.id,
      serviceId: servico.corpo.service.id,
      startAt: instanteLocalDe(hora),
      consumer: { mode: "new", data: { name, whatsapp } },
    });
    expect(reserva.status, JSON.stringify(reserva.corpo)).toBe(201);
    const consumidor = reserva.corpo.appointment.consumer.id;
    const versao = await api<{ updatedAt: string }>(page, `${base}/consumers/${consumidor}/whatsapp-consent`);
    const aceite = await api(page, `${base}/consumers/${consumidor}/whatsapp-consent`, "POST", {
      tipo: "OPT_IN",
      canal: "PRESENCIAL",
      declaracao: true,
      expectedUpdatedAt: versao.corpo.updatedAt,
    });
    expect(aceite.status, JSON.stringify(aceite.corpo)).toBe(200);
  }

  // ------------------------------------------------- selo e quatro abas
  await page.goto("/conta/agendamentos");
  await expect(page.getByTestId("selo-central-de-mensagens")).toHaveText("2");
  let painel = await abrirCentral(page);
  for (const aba of ["pendentes", "proximas", "enviadas", "vencidas"]) await expect(painel.getByTestId(`aba-${aba}`)).toBeVisible();
  await expect(painel.getByTestId("aviso-da-declaracao")).toContainText("O envio é manual. Confirme aqui após enviar pelo WhatsApp.");
  // A explicação fica a um toque ("Por que confirmar?").
  await expect(painel.getByTestId("explicacao-da-declaracao")).toBeHidden();
  await painel.getByText("Por que confirmar?").click();
  await expect(painel.getByTestId("explicacao-da-declaracao")).toHaveText(
    "O WhatsApp não informa ao TimVix se a mensagem foi enviada ou recebida. “Enviada” é a declaração de quem enviou.",
  );
  const daBia = (p: typeof painel) => p.getByTestId("mensagem-da-central").filter({ hasText: "Bia Souza" });
  const doCaio = (p: typeof painel) => p.getByTestId("mensagem-da-central").filter({ hasText: "Caio Lima" });
  const item = daBia(painel);
  await expect(item.getByTestId("selo-do-tipo")).toHaveText("Confirmação");
  await expect(item.getByTestId("abrir-no-whatsapp")).toHaveText("Abrir no WhatsApp");

  // ---------------------------- abrir: reserva no servidor, depois o wa.me
  const url = await abrirNoWhatsapp(context, () => item.getByTestId("abrir-no-whatsapp").click());
  expect(url).toMatch(/^https:\/\/wa\.me\/5511987654321\?text=/);
  const texto = decodeURIComponent(new URL(url).searchParams.get("text") ?? "");
  expect(texto).toMatch(new RegExp(`^Olá, Bia! Seu agendamento com ${estabelecimento} está confirmado para \\d{2}/\\d{2}/\\d{4} às 09:00\\.`));
  await expect(item.getByTestId("reserva-da-mensagem")).toContainText("Você abriu às");
  // Contagem da reserva: anda no navegador, sem chamar a central no servidor.
  const tempo = item.getByTestId("tempo-da-reserva");
  await expect(tempo).toHaveText(/^Reserva termina em [45]:\d{2}$/);
  const chamadas: string[] = [];
  const contar = (r: { url(): string }) => {
    if (r.url().includes("/whatsapp-manual")) chamadas.push(r.url());
  };
  page.on("request", contar);
  const antes = await tempo.textContent();
  await expect.poll(() => tempo.textContent(), { timeout: 5_000 }).not.toBe(antes);
  page.off("request", contar);
  expect(chamadas).toEqual([]);
  // Já aberta: "Reabrir WhatsApp" pede ao servidor (nenhum link guardado na
  // tela) e volta pela mesma tentativa, sem renovar o prazo.
  const reabertura = (p: Page) => p.waitForResponse((r) => r.url().endsWith("/reabrir") && r.request().method() === "POST");
  const pedido = reabertura(page);
  expect(await abrirNoWhatsapp(context, () => item.getByTestId("reabrir-whatsapp").click())).toBe(url);
  const resposta = (await (await pedido).json()) as { tentativaId: string; expiraEm: string };
  const [vigente] = await noBanco<{ id: string; expires_at: Date }>(
    `SELECT id, expires_at FROM notification_manual_attempts WHERE tenant_id = $1`,
    [tenantId],
  );
  expect(resposta.tentativaId).toBe(vigente.id);
  expect(new Date(resposta.expiraEm).getTime()).toBe(new Date(vigente.expires_at).getTime());
  await expect(tempo).not.toHaveText("Reserva termina em 5:00");

  // ------------- retorno do WhatsApp no celular: a aba foi recarregada
  await page.setViewportSize(CELULAR);
  await page.reload();
  painel = await abrirCentral(page);
  await expect(daBia(painel).getByTestId("reserva-da-mensagem")).toContainText("Enviou a mensagem?");
  await semRolagemHorizontal(page);
  // Depois de recarregar: o mesmo caminho, pela mesma tentativa.
  expect(await abrirNoWhatsapp(context, () => daBia(painel).getByTestId("reabrir-whatsapp").click())).toBe(url);
  await expect(daBia(painel).getByTestId("reserva-da-mensagem")).toContainText("Você abriu às");
  expect(
    await noBanco(`SELECT id FROM notification_manual_attempts WHERE tenant_id = $1`, [tenantId]),
  ).toHaveLength(1);

  // "Ainda não" devolve a mensagem para a fila.
  await daBia(painel).getByTestId("ainda-nao").click();
  await expect(daBia(painel).getByTestId("abrir-no-whatsapp")).toBeVisible();
  await expect(daBia(painel).getByTestId("reserva-da-mensagem")).toHaveCount(0);

  // ------------------------------------- duas abas da mesma conta
  const outra = await context.newPage();
  await outra.setViewportSize(COMPUTADOR);
  await outra.goto("/conta/agendamentos");
  const painelOutra = await abrirCentral(outra);
  await expect(daBia(painelOutra).getByTestId("abrir-no-whatsapp")).toBeVisible();
  // A primeira aba abre; a segunda ainda mostra a lista antiga.
  await abrirNoWhatsapp(context, () => daBia(painel).getByTestId("abrir-no-whatsapp").click());
  await daBia(painelOutra).getByTestId("abrir-no-whatsapp").click();
  await expect(daBia(painelOutra).getByTestId("minha-em-aberto")).toContainText("Você já abriu esta mensagem");
  // A segunda reabre a MESMA tentativa (nenhuma tentativa nova).
  await abrirNoWhatsapp(context, () => daBia(painelOutra).getByTestId("minha-em-aberto").getByRole("button", { name: "Reabrir WhatsApp" }).click());
  await expect(daBia(painelOutra).getByTestId("reserva-da-mensagem")).toContainText("Você abriu às");
  const abertasDaBia = await noBanco<{ id: string }>(
    `SELECT id FROM notification_manual_attempts WHERE tenant_id = $1 AND outcome IS NULL`,
    [tenantId],
  );
  expect(abertasDaBia).toHaveLength(1);
  // "Sim" na primeira aba vale para as duas.
  await daBia(painel).getByTestId("sim-enviei").click();
  await expect(painel.getByTestId("resultado-da-resposta")).toHaveText("Envio registrado como declarado por você.");
  // A segunda aba ainda mostra a reserva: reabrir é recusado pelo servidor e nada abre.
  await daBia(painelOutra).getByTestId("reabrir-whatsapp").click();
  await expect(painelOutra.getByTestId("lista-pendentes")).not.toContainText("Bia Souza");
  await painelOutra.getByTestId("aba-enviadas").click();
  await expect(painelOutra.getByTestId("lista-enviadas")).toContainText("Bia Souza");
  await outra.close();

  // --------------------------- reserva expirada: alerta antes de abrir
  await page.reload();
  painel = await abrirCentral(page);
  await abrirNoWhatsapp(context, () => doCaio(painel).getByTestId("abrir-no-whatsapp").click());
  // Recua só a tentativa aberta agora (o relógio da API segue o real).
  const recuadas = await noBanco<{ id: string }>(
    `UPDATE notification_manual_attempts SET opened_at = opened_at - interval '10 minutes', expires_at = expires_at - interval '10 minutes'
      WHERE tenant_id = $1 AND outcome IS NULL RETURNING id`,
    [tenantId],
  );
  expect(recuadas).toHaveLength(1);
  // Na mesma aba, sem recarregar: o servidor diz que a abertura terminou; nada abre.
  await doCaio(painel).getByTestId("reabrir-whatsapp").click();
  await expect(doCaio(painel)).toContainText("Esta abertura já terminou");
  await page.reload();
  painel = await abrirCentral(page);
  await expect(doCaio(painel).getByTestId("alerta-da-mensagem")).toContainText(
    "Esta mensagem foi aberta anteriormente, mas o envio não foi confirmado. Verifique antes de enviar novamente.",
  );
  await expect(doCaio(painel).getByTestId("abrir-no-whatsapp")).toHaveText("Reabrir WhatsApp");
  // A pergunta da tentativa expirada continua respondível (nada se perde).
  await expect(painel.getByTestId("aberturas-sem-resposta")).toContainText("Enviou a mensagem?");
  await doCaio(painel).getByTestId("abrir-no-whatsapp").click();
  await expect(doCaio(painel).getByTestId("alerta-aberta-antes")).toContainText("Verifique antes de enviar novamente");
  await expect(doCaio(painel).getByTestId("abrir-mesmo-assim")).toHaveText("Verifiquei, reabrir WhatsApp");
  await abrirNoWhatsapp(context, () => doCaio(painel).getByTestId("abrir-mesmo-assim").click());
  await doCaio(painel).getByTestId("sim-enviei").click();
  await expect(painel.getByTestId("resultado-da-resposta")).toHaveText("Envio registrado como declarado por você.");
  await painel.getByTestId("aba-enviadas").click();
  await expect(painel.getByTestId("lista-enviadas")).toContainText("Caio Lima");
  await expect(painel.getByTestId("lista-enviadas")).toContainText("Envio declarado por Dona Central");
  await expect(painel.getByTestId("lista-enviadas")).toContainText("O WhatsApp não confirma o recebimento.");
  // A pergunta da tentativa expirada ainda espera resposta: "Ainda não" a encerra sem marcar nada.
  await painel.getByTestId("aberturas-sem-resposta").getByRole("button", { name: "Ainda não" }).click();
  await expect(painel.getByTestId("aberturas-sem-resposta")).toHaveCount(0);

  // --------------------------- 320 a 430 px e computador, nos quatro temas
  for (const tema of TEMAS) {
    await page.evaluate((t) => localStorage.setItem("agenda-cloud:aparencia", t), tema);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
    const p = await abrirCentral(page);
    for (const width of LARGURAS_DO_CELULAR) {
      await page.setViewportSize({ width, height: 780 });
      await semRolagemHorizontal(page);
      await expect(p.getByTestId("aba-vencidas")).toBeInViewport();
      await page.screenshot({ path: test.info().outputPath(`central-${tema}-${width}.png`) });
    }
    await page.setViewportSize(COMPUTADOR);
    await page.screenshot({ path: test.info().outputPath(`central-${tema}-computador.png`) });
    await page.setViewportSize(CELULAR);
  }
});
