// Modelos de acesso em "Equipe e acessos", de ponta a ponta, pela tela,
// contra o backend real e o PostgreSQL DESCARTÁVEL
// (docs/plans/modelos-de-acesso.md).
//
// 1. Criar: o formulário começa em Personalizado, sem nada marcado, com o
//    catálogo inteiro à vista e o que ainda não se libera bloqueado e
//    explicado na própria matriz. Recepcionista preenche a sugestão (três
//    níveis incluídos) sem mexer no cargo; o dono ajusta; trocar para Gerente
//    pede confirmação com as diferenças, e "Manter minhas escolhas" não muda
//    nada; confirmada, a sugestão do Gerente destaca as permissões de
//    autorizar e diz o que ficou de fora (própria agenda, sem profissional).
//    Personalizado não mexe nas marcações. Nada é gravado antes de criar; o
//    vínculo guarda exatamente as linhas escolhidas.
// 2. Editar: abre com exatamente o salvo, sem modelo escolhido; outro modelo
//    pede confirmação; trocar e cancelar não grava nada; trocar e salvar
//    grava o novo conjunto.
// 3. Sem rolagem horizontal em 1280, 390 e 360 px, claro e escuro, com
//    capturas do computador e do celular.
//
// Invocação própria (`npm run test:browser:modelos-de-acesso`): 1 login.
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API_DE_TESTE, conectarBancoDeTeste, criarContaDeTeste } from "./support/contas-de-teste";

const SENHA_DONO = "senha-do-dono-modelos-1";
const SENHA_RITA = "senha-da-rita-recepcao-1";
const id = () => randomUUID().replaceAll("-", "").slice(0, 10);
const chave = () => randomUUID().replaceAll("-", "");

const LINHAS_DA_RECEPCIONISTA = [
  "AGENDAMENTO_CANCELAR:GRANTED",
  "AGENDAMENTO_CRIAR:GRANTED",
  "AGENDAMENTO_EDITAR:GRANTED",
  "AGENDA_GERENCIAR:GRANTED",
  "AGENDA_VISUALIZAR:GRANTED",
  "CAIXA_ABRIR:GRANTED",
  "CAIXA_ENTRADA:GRANTED",
  "CAIXA_FECHAR:GRANTED",
  "CAIXA_SANGRIA:APPROVAL",
  "CONSUMIDORES_GERENCIAR:GRANTED",
  "CONSUMIDORES_VISUALIZAR:GRANTED",
  "ESTOQUE_VISUALIZAR:GRANTED",
  "PROFISSIONAIS_VISUALIZAR:GRANTED",
  "RECEBIMENTOS_ESTORNAR:APPROVAL",
  "RECEBIMENTOS_REGISTRAR:GRANTED",
  "RECEBIMENTOS_VISUALIZAR:GRANTED",
  "SERVICOS_VISUALIZAR:GRANTED",
  "SOLICITACOES_TRATAR:GRANTED",
  "SOLICITACOES_VISUALIZAR:GRANTED",
  "VENDAS_ALTERAR_PRECO:APPROVAL",
  "VENDAS_CANCELAR:APPROVAL",
  "VENDAS_ESPERA_OUTRAS:GRANTED",
  "VENDAS_RECEBER:GRANTED",
  "VENDAS_RECEBER_OUTRAS:GRANTED",
  "VENDAS_REGISTRAR:GRANTED",
];

/** Sem rolagem horizontal em 1280, 390 e 360 px, claro e escuro. Guarda a
 * tela do computador (1280, claro) e a do celular (390, escuro). */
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

test("modelos de acesso: sugestão visível e ajustável, confirmação ao trocar, nada gravado antes de salvar", async ({ page }) => {
  test.setTimeout(300_000);
  const marca = `modelo-${id()}`;
  const loginRita = `rita@${marca}`;
  const db = await conectarBancoDeTeste();
  const main = page.getByRole("main");
  // Todo acesso individual tem papel interno GERENTE: o `finally` suspende os
  // deste estabelecimento (e só deste), também quando o teste falha.
  let estabelecimento: string | undefined;
  try {
    // ------------------------------------------------------------- cenário
    const dono = await criarContaDeTeste(page.request, {
      ownerName: "Dono Modelos",
      businessName: `${marca} Salão`,
      email: `${marca}-dono@example.test`,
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
    // Controle de caixa ativo (sem equipe, nenhuma escolha por pessoa).
    const controle = `${API_DE_TESTE}/tenants/${tenantId}/cash-control`;
    expect((await page.request.post(`${API_DE_TESTE}/platform/reauth`, { data: { password: SENHA_DONO } })).status()).toBe(204);
    const { version } = (await (await page.request.get(`${controle}/activation-preview`)).json()) as { version: string };
    const ativacao = await page.request.post(`${controle}/activate`, { data: { requestKey: chave(), expectedVersion: version, choices: [] } });
    expect(ativacao.status(), await ativacao.text()).toBe(200);
    const acessosDaEquipe = async () =>
      Number((await db.query(`SELECT count(*)::int AS n FROM memberships WHERE tenant_id = $1 AND role <> 'DONO'`, [tenantId])).rows[0].n);

    // ------------------------------------------------------------ 1. criar
    await page.goto("/conta/configuracoes/equipe");
    await expect(main.getByRole("heading", { name: "Equipe e acessos" })).toBeVisible();
    await main.getByRole("button", { name: "Criar acesso", exact: true }).click();
    const form = page.getByTestId("criar-acesso-individual");
    const seletor = form.getByTestId("seletor-de-modelo");
    const modelo = (chaveDoModelo: string) => seletor.getByTestId(`modelo-${chaveDoModelo}`).getByRole("radio");
    const caixa = (permissao: string) => form.getByTestId(`individual-${permissao}`).getByRole("checkbox");
    const nivel = (acao: string, n: string) => form.getByTestId(`nivel-${acao}-${n}`);
    const resumo = form.getByTestId("resumo-individual");

    // Começa em Personalizado, sem nada marcado; o catálogo está inteiro.
    await expect(seletor.getByRole("radio")).toHaveCount(4);
    await expect(modelo("PERSONALIZADO")).toBeChecked();
    await expect(resumo).toContainText("Nenhuma permissão");
    await expect(caixa("DASHBOARD_VISUALIZAR")).toBeEnabled();
    await expect(caixa("CAIXA_ABRIR")).not.toBeChecked();
    // O que ainda não se libera aparece na matriz, bloqueado e explicado.
    const equipeIndisponivel = form.getByTestId("indisponivel-EQUIPE");
    await expect(equipeIndisponivel.getByRole("checkbox")).toBeDisabled();
    await expect(equipeIndisponivel).toContainText("Continua só do dono");
    await expect(form.getByTestId("indisponivel-UNIFICAR_CLIENTES")).toContainText("Só o dono unifica clientes");

    await form.getByLabel("Nome da pessoa").fill("Rita Lima");
    await form.getByTestId("cargo-individual").fill("Atendente");
    await form.getByLabel("Login").fill(loginRita);
    await form.getByLabel("Senha", { exact: true }).fill(SENHA_RITA);
    await form.getByLabel("Confirmar senha").fill(SENHA_RITA);

    // Recepcionista: preenche a sugestão, sem mexer no cargo.
    await modelo("RECEPCIONISTA").check();
    await expect(seletor.getByTestId("modelo-aplicado")).toContainText("Sugestão do modelo Recepcionista aplicada");
    await expect(form.getByTestId("cargo-individual")).toHaveValue("Atendente");
    await expect(caixa("AGENDA_VISUALIZAR")).toBeChecked();
    await expect(caixa("ESTOQUE_VISUALIZAR")).toBeChecked();
    await expect(caixa("CAIXA_ABRIR")).toBeChecked();
    await expect(nivel("VENDAS_CANCELAR", "AUTORIZACAO")).toBeChecked();
    await expect(nivel("VENDAS_ALTERAR_PRECO", "AUTORIZACAO")).toBeChecked();
    await expect(nivel("RECEBIMENTOS_ESTORNAR", "AUTORIZACAO")).toBeChecked();
    await expect(nivel("CAIXA_SANGRIA", "AUTORIZACAO")).toBeChecked();
    await expect(nivel("VENDAS_ESTORNAR_RECEBIMENTO", "BLOQUEADA")).toBeChecked();
    // Fora da sugestão, mas à vista e liberável: o modelo não limita.
    await expect(caixa("DASHBOARD_VISUALIZAR")).not.toBeChecked();
    await expect(caixa("DASHBOARD_VISUALIZAR")).toBeEnabled();
    await expect(caixa("ESTOQUE_MOVIMENTAR")).not.toBeChecked();
    await expect(caixa("ESTOQUE_MOVIMENTAR")).toBeEnabled();
    await expect(form.getByTestId("resumo-autorizar")).toHaveCount(0);
    await expect(resumo).toContainText("cancelar vendas (somente com autorização)");
    expect(await acessosDaEquipe()).toBe(0);
    await semRolagemHorizontal(page, "1-recepcionista-sugerida");

    // O dono ajusta: a tela diz que a sugestão foi ajustada.
    await caixa("CONSUMIDORES_GERENCIAR").uncheck();
    await expect(seletor.getByTestId("modelo-aplicado")).toContainText("Você ajustou a sugestão do modelo Recepcionista");

    // Trocar para Gerente pede confirmação (a escolha só muda ao confirmar);
    // "Manter" não muda nada.
    await modelo("GERENTE").click();
    const confirmar = seletor.getByTestId("confirmar-modelo");
    await expect(confirmar).toContainText("Trocar suas escolhas pela sugestão do modelo Gerente?");
    await expect(confirmar).toContainText("Passa a poder:");
    await expect(confirmar).toContainText("cadastrar");
    await expect(confirmar).toContainText("de somente com autorização para permitida diretamente");
    await expect(confirmar).toContainText("Exige um profissional da Agenda ligado a este acesso.");
    await semRolagemHorizontal(page, "1-confirmar-troca");
    await confirmar.getByRole("button", { name: "Manter minhas escolhas" }).click();
    await expect(confirmar).toHaveCount(0);
    await expect(modelo("RECEPCIONISTA")).toBeChecked();
    await expect(caixa("CONSUMIDORES_GERENCIAR")).not.toBeChecked();
    await expect(nivel("VENDAS_CANCELAR", "AUTORIZACAO")).toBeChecked();

    // Confirmada, a sugestão do Gerente destaca as permissões de autorizar e
    // diz o que ficou de fora.
    await modelo("GERENTE").click();
    await confirmar.getByRole("button", { name: "Trocar pela sugestão" }).click();
    await expect(modelo("GERENTE")).toBeChecked();
    await expect(nivel("VENDAS_CANCELAR", "PERMITIDA")).toBeChecked();
    await expect(caixa("COMISSOES_GERENCIAR")).not.toBeChecked();
    await expect(caixa("ATENDIMENTO_PROPRIO_VER")).not.toBeChecked();
    const autorizar = form.getByTestId("resumo-autorizar");
    await expect(autorizar.getByRole("listitem")).toHaveCount(5);
    await expect(autorizar).toContainText("Autorizar sangrias");
    await expect(seletor.getByTestId("modelo-nao-aplicadas")).toContainText("Ver a própria agenda: Exige um profissional da Agenda ligado a este acesso.");
    await expect(form.getByTestId("cargo-individual")).toHaveValue("Atendente");
    await semRolagemHorizontal(page, "1-gerente-sugerido");

    // Personalizado não mexe nas marcações.
    await modelo("PERSONALIZADO").check();
    await expect(autorizar.getByRole("listitem")).toHaveCount(5);
    await expect(nivel("VENDAS_CANCELAR", "PERMITIDA")).toBeChecked();

    // A sugestão aplicada não foi ajustada: volta à Recepcionista sem perguntar.
    await modelo("RECEPCIONISTA").check();
    await expect(confirmar).toHaveCount(0);
    await expect(nivel("VENDAS_CANCELAR", "AUTORIZACAO")).toBeChecked();
    await expect(caixa("CONSUMIDORES_GERENCIAR")).toBeChecked();
    expect(await acessosDaEquipe()).toBe(0);

    await form.getByRole("button", { name: "Criar acesso" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(page.getByTestId("acesso-criado-usuario")).toHaveText(loginRita);
    await page.getByTestId("acesso-individual-criado").getByRole("button", { name: "Concluir" }).click();

    const [vinculo] = (
      await db.query(`SELECT m.id, m.access_model, m.job_title, m.role::text AS role FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.username = $1`, [
        loginRita,
      ])
    ).rows;
    expect(vinculo).toMatchObject({ access_model: "INDIVIDUAL", job_title: "Atendente", role: "GERENTE" });
    const linhas = async () =>
      (
        await db.query(`SELECT permission::text || ':' || mode::text AS l FROM membership_permission_overrides WHERE membership_id = $1`, [vinculo.id])
      ).rows
        .map((r: { l: string }) => r.l)
        .sort();
    expect(await linhas()).toEqual(LINHAS_DA_RECEPCIONISTA);

    // ----------------------------------------------------------- 2. editar
    const cartao = page.getByTestId("acesso-equipe").filter({ hasText: "Rita Lima" });
    await cartao.getByRole("button", { name: "Editar acesso" }).click();
    const edicao = cartao.getByTestId("editar-acesso-individual");
    const seletorDaEdicao = edicao.getByTestId("seletor-de-modelo");
    const modeloNaEdicao = (k: string) => seletorDaEdicao.getByTestId(`modelo-${k}`).getByRole("radio");
    // Exatamente o salvo, sem modelo escolhido.
    await expect(seletorDaEdicao.getByTestId("modelo-salvo")).toBeVisible();
    for (const k of ["GERENTE", "PROFISSIONAL", "RECEPCIONISTA", "PERSONALIZADO"]) await expect(modeloNaEdicao(k)).not.toBeChecked();
    await expect(edicao.getByTestId("nivel-CAIXA_SANGRIA-AUTORIZACAO")).toBeChecked();
    await expect(edicao.getByTestId("individual-CONSUMIDORES_GERENCIAR").getByRole("checkbox")).toBeChecked();
    await expect(edicao.getByTestId("resumo-autorizar")).toHaveCount(0);

    // Outro modelo sobre as permissões salvas: confirmação com as diferenças.
    await modeloNaEdicao("GERENTE").click();
    const confirmarNaEdicao = seletorDaEdicao.getByTestId("confirmar-modelo");
    await expect(confirmarNaEdicao).toContainText("Muda o nível:");
    await semRolagemHorizontal(page, "2-edicao-confirmar-troca");
    await confirmarNaEdicao.getByRole("button", { name: "Trocar pela sugestão" }).click();
    await expect(edicao.getByTestId("resumo-autorizar").getByRole("listitem")).toHaveCount(5);
    // Trocar não grava nada; cancelar descarta.
    expect(await linhas()).toEqual(LINHAS_DA_RECEPCIONISTA);
    await edicao.getByRole("button", { name: "Cancelar" }).click();
    expect(await linhas()).toEqual(LINHAS_DA_RECEPCIONISTA);

    // Reaberta, mostra de novo o salvo; agora troca e salva.
    await cartao.getByRole("button", { name: "Editar acesso" }).click();
    await expect(edicao.getByTestId("nivel-CAIXA_SANGRIA-AUTORIZACAO")).toBeChecked();
    await modeloNaEdicao("GERENTE").click();
    await confirmarNaEdicao.getByRole("button", { name: "Trocar pela sugestão" }).click();
    await edicao.getByRole("button", { name: "Salvar acesso" }).click();
    await confirmarSenhaSePedir(page, SENHA_DONO);
    await expect(edicao).toHaveCount(0);
    const depois = await linhas();
    expect(depois.filter((l) => l.endsWith(":APPROVAL"))).toEqual([]);
    expect(depois.filter((l) => l.includes("_AUTORIZAR"))).toEqual([
      "CAIXA_SANGRIA_AUTORIZAR:GRANTED",
      "RECEBIMENTOS_ESTORNAR_AUTORIZAR:GRANTED",
      "VENDAS_ALTERAR_PRECO_AUTORIZAR:GRANTED",
      "VENDAS_CANCELAR_AUTORIZAR:GRANTED",
      "VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR:GRANTED",
    ]);
    expect(depois).not.toContain("COMISSOES_GERENCIAR:GRANTED");
    expect(depois.filter((l) => l.startsWith("ATENDIMENTO_PROPRIO"))).toEqual([]);
    const [{ job_title }] = (await db.query(`SELECT job_title FROM memberships WHERE id = $1`, [vinculo.id])).rows;
    expect(job_title).toBe("Atendente");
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
