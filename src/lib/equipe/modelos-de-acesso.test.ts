import { describe, expect, it } from "vitest";
import type { ItemDoCatalogoIndividual, ModeloDeAcesso, PermissaoIndividual } from "./contratos";
import {
  SELECAO_VAZIA,
  aplicarModelo,
  diferencaDeSelecao,
  mesmaSelecao,
  precisaConfirmar,
  textoDaMudanca,
} from "./modelos-de-acesso";
import { autorizacoesConcedidas, motivoDoBloqueio } from "./permissoes-individuais";

function item(permission: PermissaoIndividual, area: string, extra: Partial<ItemDoCatalogoIndividual> = {}): ItemDoCatalogoIndividual {
  return {
    permission,
    area,
    areaLabel: area,
    label: `Rótulo ${permission}`,
    detail: `Detalhe ${permission}`,
    requires: [],
    suggests: [],
    needsProfessional: false,
    approvable: false,
    grantable: true,
    unavailableReason: null,
    ...extra,
  };
}

// Recorte do catálogo do servidor: própria agenda, estoque, vendas com três
// níveis e uma permissão de autorizar.
const CATALOGO: ItemDoCatalogoIndividual[] = [
  item("ATENDIMENTO_PROPRIO_VER", "AGENDA_PROPRIA", { needsProfessional: true }),
  item("ATENDIMENTO_PROPRIO_INICIAR", "AGENDA_PROPRIA", { needsProfessional: true, requires: ["ATENDIMENTO_PROPRIO_VER"] }),
  item("ESTOQUE_VISUALIZAR", "ESTOQUE"),
  item("ESTOQUE_MOVIMENTAR", "ESTOQUE", { requires: ["ESTOQUE_VISUALIZAR"] }),
  item("VENDAS_REGISTRAR", "VENDAS"),
  item("VENDAS_ALTERAR_PRECO", "VENDAS", { requires: ["VENDAS_REGISTRAR"], approvable: true }),
  item("VENDAS_VISUALIZAR", "VENDAS"),
  item("VENDAS_CANCELAR", "VENDAS", { approvable: true }),
  item("VENDAS_CANCELAR_AUTORIZAR", "VENDAS", { requires: ["VENDAS_CANCELAR", "VENDAS_VISUALIZAR"] }),
];

function modelo(extra: Partial<ModeloDeAcesso>): ModeloDeAcesso {
  return { key: "X", label: "X", description: "", granted: [], approval: [], omitted: [], ...extra };
}

const GERENTE = modelo({
  key: "GERENTE",
  label: "Gerente",
  granted: [
    "ATENDIMENTO_PROPRIO_VER",
    "ATENDIMENTO_PROPRIO_INICIAR",
    "ESTOQUE_VISUALIZAR",
    "ESTOQUE_MOVIMENTAR",
    "VENDAS_REGISTRAR",
    "VENDAS_ALTERAR_PRECO",
    "VENDAS_VISUALIZAR",
    "VENDAS_CANCELAR",
    "VENDAS_CANCELAR_AUTORIZAR",
  ],
});
const RECEPCAO = modelo({
  key: "RECEPCIONISTA",
  label: "Recepcionista",
  granted: ["ESTOQUE_VISUALIZAR", "VENDAS_REGISTRAR"],
  approval: ["VENDAS_ALTERAR_PRECO", "VENDAS_CANCELAR"],
  omitted: [{ label: "Caixa", reason: "Aparecem depois que o dono ativar o controle de caixa." }],
});

describe("aplicar um modelo", () => {
  it("preenche só a sugestão do modelo, com profissional ligado", () => {
    const r = aplicarModelo(CATALOGO, GERENTE, true);
    expect(r.marcadas).toEqual(GERENTE.granted);
    expect(r.comAutorizacao).toEqual([]);
    expect(r.naoAplicadas).toEqual([]);
  });

  it("sem profissional ligado, a própria agenda fica de fora, com o motivo", () => {
    const r = aplicarModelo(CATALOGO, GERENTE, false);
    expect(r.marcadas).not.toContain("ATENDIMENTO_PROPRIO_VER");
    expect(r.marcadas).not.toContain("ATENDIMENTO_PROPRIO_INICIAR");
    expect(r.naoAplicadas.map((n) => n.motivo)).toEqual([
      "Exige um profissional da Agenda ligado a este acesso.",
      "Exige um profissional da Agenda ligado a este acesso.",
    ]);
  });

  it("o que o dono não pode liberar (adicional, restrição) fica de fora, e em cadeia o que dependia", () => {
    const catalogo = CATALOGO.map((c) =>
      c.permission === "VENDAS_VISUALIZAR" ? { ...c, grantable: false, unavailableReason: "DONO_SEM_PERMISSAO" as const } : c,
    ).map((c) => (c.permission === "ESTOQUE_VISUALIZAR" ? { ...c, grantable: false, unavailableReason: "ADICIONAL" as const } : c));
    const r = aplicarModelo(catalogo, GERENTE, true);
    expect(r.marcadas).toEqual(["ATENDIMENTO_PROPRIO_VER", "ATENDIMENTO_PROPRIO_INICIAR", "VENDAS_REGISTRAR", "VENDAS_ALTERAR_PRECO", "VENDAS_CANCELAR"]);
    expect(r.naoAplicadas).toEqual([
      { rotulo: "Rótulo ESTOQUE_VISUALIZAR", motivo: "Depende de um adicional ou recurso que o estabelecimento não contratou.", comAutorizacao: false },
      { rotulo: "Rótulo ESTOQUE_MOVIMENTAR", motivo: "Depende de “rótulo estoque_visualizar”, que não pode ser liberada agora.", comAutorizacao: false },
      { rotulo: "Rótulo VENDAS_VISUALIZAR", motivo: "Você não pode liberar o que você mesmo não pode fazer.", comAutorizacao: false },
      { rotulo: "Rótulo VENDAS_CANCELAR_AUTORIZAR", motivo: "Depende de “rótulo vendas_visualizar”, que não pode ser liberada agora.", comAutorizacao: false },
    ]);
  });

  it("ações somente com autorização entram com as dependências permitidas; o que não existe aqui volta explicado", () => {
    const r = aplicarModelo(CATALOGO, RECEPCAO, false);
    expect(r.marcadas).toEqual(["ESTOQUE_VISUALIZAR", "VENDAS_REGISTRAR"]);
    expect(r.comAutorizacao).toEqual(["VENDAS_ALTERAR_PRECO", "VENDAS_CANCELAR"]);
    expect(r.naoAplicadas).toEqual([{ rotulo: "Caixa", motivo: "Aparecem depois que o dono ativar o controle de caixa.", comAutorizacao: false }]);
  });

  it("autorização cuja ação não pode ser liberada fica bloqueada, nunca vira permitida", () => {
    const catalogo = CATALOGO.map((c) => (c.permission === "VENDAS_CANCELAR" ? { ...c, grantable: false, unavailableReason: "ADICIONAL" as const } : c));
    const r = aplicarModelo(catalogo, RECEPCAO, false);
    expect(r.comAutorizacao).toEqual(["VENDAS_ALTERAR_PRECO"]);
    expect(r.marcadas).not.toContain("VENDAS_CANCELAR");
    expect(r.naoAplicadas[0]).toMatchObject({ rotulo: "Rótulo VENDAS_CANCELAR", comAutorizacao: true });
  });

  it("item do modelo fora do catálogo não é marcado", () => {
    const r = aplicarModelo(CATALOGO, modelo({ granted: ["CAIXA_ABRIR"], approval: ["CAIXA_SANGRIA"] }), true);
    expect(r.marcadas).toEqual([]);
    expect(r.comAutorizacao).toEqual([]);
    expect(r.naoAplicadas.map((n) => n.rotulo)).toEqual(["CAIXA_ABRIR", "CAIXA_SANGRIA"]);
  });

  it("a seleção é uma cópia: mudar o modelo depois não muda o que já foi aplicado", () => {
    const m = modelo({ granted: ["VENDAS_REGISTRAR"] });
    const r = aplicarModelo(CATALOGO, m, true);
    m.granted.push("ESTOQUE_VISUALIZAR");
    expect(r.marcadas).toEqual(["VENDAS_REGISTRAR"]);
  });
});

describe("trocar de modelo", () => {
  const gerente = aplicarModelo(CATALOGO, GERENTE, true);
  const recepcao = aplicarModelo(CATALOGO, RECEPCAO, true);

  it("formulário vazio, ou a última sugestão sem ajuste: troca sem perguntar", () => {
    expect(precisaConfirmar(SELECAO_VAZIA, null, gerente)).toBe(false);
    expect(precisaConfirmar(gerente, gerente, recepcao)).toBe(false);
  });

  it("depois de ajustar, pede confirmação", () => {
    const ajustada = { ...gerente, marcadas: gerente.marcadas.filter((p) => p !== "ESTOQUE_MOVIMENTAR") };
    expect(precisaConfirmar(ajustada, gerente, recepcao)).toBe(true);
  });

  it("na edição, as permissões salvas são escolhas do dono: pede confirmação", () => {
    const salvas = { marcadas: ["VENDAS_REGISTRAR"] as PermissaoIndividual[], comAutorizacao: [] };
    expect(precisaConfirmar(salvas, null, recepcao)).toBe(true);
  });

  it("se nada mudaria, não pergunta", () => {
    expect(precisaConfirmar(recepcao, null, { marcadas: [...recepcao.marcadas].reverse(), comAutorizacao: recepcao.comAutorizacao })).toBe(false);
    expect(mesmaSelecao(recepcao, { ...recepcao, comAutorizacao: [] })).toBe(false);
  });

  it("a diferença mostra o que entra, o que sai e a troca de nível", () => {
    const d = diferencaDeSelecao(CATALOGO, gerente, recepcao);
    expect(d.entram).toEqual([]);
    expect(d.saem).toEqual([
      "Rótulo ATENDIMENTO_PROPRIO_VER",
      "Rótulo ATENDIMENTO_PROPRIO_INICIAR",
      "Rótulo ESTOQUE_MOVIMENTAR",
      "Rótulo VENDAS_VISUALIZAR",
      "Rótulo VENDAS_CANCELAR_AUTORIZAR",
    ]);
    expect(d.niveis.map(textoDaMudanca)).toEqual([
      "Rótulo VENDAS_ALTERAR_PRECO: de permitida diretamente para somente com autorização",
      "Rótulo VENDAS_CANCELAR: de permitida diretamente para somente com autorização",
    ]);
    expect(diferencaDeSelecao(CATALOGO, SELECAO_VAZIA, recepcao).niveis.map((n) => [n.de, n.para])).toEqual([
      ["BLOQUEADA", "AUTORIZACAO"],
      ["BLOQUEADA", "AUTORIZACAO"],
    ]);
  });
});

describe("matriz: bloqueio por dependência e destaque de autorizar", () => {
  it("item disponível cuja dependência não pode ser liberada fica bloqueado, com o motivo", () => {
    const catalogo = CATALOGO.map((c) => (c.permission === "VENDAS_VISUALIZAR" ? { ...c, grantable: false, unavailableReason: "ADICIONAL" as const } : c));
    const autorizar = catalogo.find((c) => c.permission === "VENDAS_CANCELAR_AUTORIZAR")!;
    expect(motivoDoBloqueio(autorizar, true, catalogo)).toBe("Depende de “rótulo vendas_visualizar”, que não pode ser liberada agora.");
    // Sem o catálogo (chamada antiga), o comportamento anterior.
    expect(motivoDoBloqueio(autorizar, true)).toBeNull();
    expect(motivoDoBloqueio(CATALOGO.find((c) => c.permission === "ESTOQUE_MOVIMENTAR")!, true, CATALOGO)).toBeNull();
  });

  it("as permissões de autorizar marcadas são listadas para o destaque", () => {
    expect(autorizacoesConcedidas(CATALOGO, ["VENDAS_CANCELAR", "VENDAS_VISUALIZAR", "VENDAS_CANCELAR_AUTORIZAR"]).map((c) => c.permission)).toEqual([
      "VENDAS_CANCELAR_AUTORIZAR",
    ]);
    expect(autorizacoesConcedidas(CATALOGO, ["VENDAS_CANCELAR"])).toEqual([]);
  });
});

// Caixa obrigatório no PDV (docs/plans/caixa-obrigatorio-no-pdv.md, seção 3.4):
// com a chave ligada, o adicional Vendas e o controle de caixa desligado, o
// servidor manda receber e estornar venda bloqueados (CAIXA_DESATIVADO). O
// modelo não muda; aplicar não marca o que está bloqueado nem o que depende
// disso, e diz o motivo.
describe("modelo com o caixa obrigatório no PDV", () => {
  const bloqueado = { grantable: false, unavailableReason: "CAIXA_DESATIVADO" as const };
  const COM_CAIXA_OBRIGATORIO: ItemDoCatalogoIndividual[] = [
    item("VENDAS_REGISTRAR", "VENDAS"),
    item("VENDAS_RECEBER", "VENDAS", bloqueado),
    item("VENDAS_RECEBER_OUTRAS", "VENDAS", { requires: ["VENDAS_RECEBER", "VENDAS_VISUALIZAR"], ...bloqueado }),
    item("VENDAS_VISUALIZAR", "VENDAS"),
    item("VENDAS_ESTORNAR_RECEBIMENTO", "VENDAS", { requires: ["VENDAS_VISUALIZAR"], approvable: true, ...bloqueado }),
    item("VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR", "VENDAS", { requires: ["VENDAS_ESTORNAR_RECEBIMENTO", "VENDAS_VISUALIZAR"] }),
  ];
  const MOTIVO = "Exige o controle de caixa ativo. O dono ativa em Configurações > Caixa.";
  const GERENTE_VENDAS = modelo({
    key: "GERENTE",
    label: "Gerente",
    granted: [
      "VENDAS_REGISTRAR",
      "VENDAS_RECEBER",
      "VENDAS_RECEBER_OUTRAS",
      "VENDAS_VISUALIZAR",
      "VENDAS_ESTORNAR_RECEBIMENTO",
      "VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR",
    ],
  });

  it("receber e estornar venda não são marcados e voltam com o motivo; o que depende deles também sai", () => {
    const r = aplicarModelo(COM_CAIXA_OBRIGATORIO, GERENTE_VENDAS, true);
    expect(r.marcadas).toEqual(["VENDAS_REGISTRAR", "VENDAS_VISUALIZAR"]);
    expect(r.comAutorizacao).toEqual([]);
    expect(r.naoAplicadas).toEqual([
      { rotulo: "Rótulo VENDAS_RECEBER", motivo: MOTIVO, comAutorizacao: false },
      { rotulo: "Rótulo VENDAS_RECEBER_OUTRAS", motivo: MOTIVO, comAutorizacao: false },
      { rotulo: "Rótulo VENDAS_ESTORNAR_RECEBIMENTO", motivo: MOTIVO, comAutorizacao: false },
      {
        rotulo: "Rótulo VENDAS_ESTORNAR_RECEBIMENTO_AUTORIZAR",
        motivo: "Depende de “rótulo vendas_estornar_recebimento”, que não pode ser liberada agora.",
        comAutorizacao: false,
      },
    ]);
  });

  it("sugerido somente com autorização, o estorno também fica de fora e nunca vira permitido", () => {
    const r = aplicarModelo(COM_CAIXA_OBRIGATORIO, modelo({ granted: ["VENDAS_VISUALIZAR"], approval: ["VENDAS_ESTORNAR_RECEBIMENTO"] }), true);
    expect(r.marcadas).toEqual(["VENDAS_VISUALIZAR"]);
    expect(r.comAutorizacao).toEqual([]);
    expect(r.naoAplicadas).toEqual([{ rotulo: "Rótulo VENDAS_ESTORNAR_RECEBIMENTO", motivo: MOTIVO, comAutorizacao: true }]);
  });

  it("com o controle de caixa ativo, nada vem bloqueado e o mesmo modelo entra inteiro", () => {
    const liberado = COM_CAIXA_OBRIGATORIO.map((c) => ({ ...c, grantable: true, unavailableReason: null }));
    const r = aplicarModelo(liberado, GERENTE_VENDAS, true);
    expect(r.marcadas).toEqual(GERENTE_VENDAS.granted);
    expect(r.naoAplicadas).toEqual([]);
  });
});
