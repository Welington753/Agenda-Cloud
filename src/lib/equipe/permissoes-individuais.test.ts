import { describe, expect, it } from "vitest";
import type { ItemDoCatalogoIndividual, PermissaoIndividual } from "./contratos";
import {
  ajustarAoProfissional,
  ajustarAutorizacoes,
  definirNivel,
  nivelDaAcao,
  alternarIndividual,
  cargoParaEnvio,
  cargoSugerido,
  diferencas,
  ehAcessoIndividualCriado,
  exigidaPorIndividual,
  filtrarCatalogo,
  gruposDoCatalogo,
  liberarTodas,
  mesmoConjunto,
  motivoDoBloqueio,
  resumoIndividual,
  rotulosDe,
  sugestoesPendentes,
} from "./permissoes-individuais";

function item(
  permission: PermissaoIndividual,
  area: string,
  extra: Partial<ItemDoCatalogoIndividual> = {},
): ItemDoCatalogoIndividual {
  return {
    permission,
    area,
    areaLabel: area === "AGENDA_PROPRIA" ? "Própria agenda" : area === "VENDAS" ? "Vendas" : "Estoque",
    label: `Rótulo ${permission}`,
    detail: `Detalhe ${permission}`,
    requires: [],
    suggests: [],
    needsProfessional: false,
    grantable: true,
    unavailableReason: null,
    ...extra,
  };
}

// Um recorte do catálogo do servidor, com dependências em cadeia.
const CATALOGO: ItemDoCatalogoIndividual[] = [
  item("ATENDIMENTO_PROPRIO_VER", "AGENDA_PROPRIA", { needsProfessional: true }),
  item("ATENDIMENTO_PROPRIO_INICIAR", "AGENDA_PROPRIA", { needsProfessional: true, requires: ["ATENDIMENTO_PROPRIO_VER"] }),
  item("ESTOQUE_VISUALIZAR", "ESTOQUE"),
  item("ESTOQUE_MOVIMENTAR", "ESTOQUE", { requires: ["ESTOQUE_VISUALIZAR"] }),
  item("ESTOQUE_CONFERIR", "ESTOQUE", { requires: ["ESTOQUE_VISUALIZAR"], grantable: false, unavailableReason: "DONO_SEM_PERMISSAO" }),
  item("VENDAS_REGISTRAR", "VENDAS"),
  item("VENDAS_RECEBER", "VENDAS", { suggests: ["VENDAS_REGISTRAR"] }),
  item("VENDAS_RECEBER_OUTRAS", "VENDAS", { requires: ["VENDAS_RECEBER"], grantable: false, unavailableReason: "ADICIONAL" }),
];

describe("marcar e desmarcar", () => {
  it("marcar traz as dependências; a ordem é a do catálogo", () => {
    expect(alternarIndividual(CATALOGO, ["VENDAS_REGISTRAR"], "ESTOQUE_MOVIMENTAR", true)).toEqual([
      "ESTOQUE_VISUALIZAR",
      "ESTOQUE_MOVIMENTAR",
      "VENDAS_REGISTRAR",
    ]);
  });

  it("desmarcar uma dependência tira em cadeia o que dependia dela", () => {
    const marcadas: PermissaoIndividual[] = ["ATENDIMENTO_PROPRIO_VER", "ATENDIMENTO_PROPRIO_INICIAR", "VENDAS_RECEBER"];
    expect(alternarIndividual(CATALOGO, marcadas, "ATENDIMENTO_PROPRIO_VER", false)).toEqual(["VENDAS_RECEBER"]);
  });

  it("sugestão de conveniência nunca é marcada sozinha, só avisada", () => {
    const marcadas = alternarIndividual(CATALOGO, [], "VENDAS_RECEBER", true);
    expect(marcadas).toEqual(["VENDAS_RECEBER"]);
    expect(sugestoesPendentes(CATALOGO, marcadas).map((s) => [s.item.permission, s.sugeridas.map((x) => x.permission)])).toEqual([
      ["VENDAS_RECEBER", ["VENDAS_REGISTRAR"]],
    ]);
    expect(sugestoesPendentes(CATALOGO, [...marcadas, "VENDAS_REGISTRAR"])).toEqual([]);
  });

  it("diz quem exige um item marcado", () => {
    const marcadas: PermissaoIndividual[] = ["ESTOQUE_VISUALIZAR", "ESTOQUE_MOVIMENTAR"];
    expect(exigidaPorIndividual(CATALOGO, marcadas, "ESTOQUE_VISUALIZAR").map((c) => c.permission)).toEqual(["ESTOQUE_MOVIMENTAR"]);
    expect(exigidaPorIndividual(CATALOGO, marcadas, "ESTOQUE_MOVIMENTAR")).toEqual([]);
  });
});

describe("profissional ligado", () => {
  it("sem profissional, a própria agenda e o que depende dela saem", () => {
    const marcadas: PermissaoIndividual[] = ["ATENDIMENTO_PROPRIO_VER", "ATENDIMENTO_PROPRIO_INICIAR", "VENDAS_REGISTRAR"];
    expect(ajustarAoProfissional(CATALOGO, marcadas, false)).toEqual(["VENDAS_REGISTRAR"]);
    expect(ajustarAoProfissional(CATALOGO, marcadas, true)).toEqual(marcadas);
  });

  it("o bloqueio explica o motivo", () => {
    const [ver] = CATALOGO;
    expect(motivoDoBloqueio(ver, false)).toMatch(/profissional da Agenda/);
    expect(motivoDoBloqueio(ver, true)).toBeNull();
    expect(motivoDoBloqueio(CATALOGO[4], true)).toMatch(/você mesmo não pode fazer/);
    expect(motivoDoBloqueio(CATALOGO[7], true)).toMatch(/adicional/);
    const semCaixa = { ...CATALOGO[7], unavailableReason: "CAIXA_DESATIVADO" as const };
    expect(motivoDoBloqueio(semCaixa, true)).toMatch(/controle de caixa ativo/);
  });
});

describe("Liberar todas as disponíveis", () => {
  it("marca só o que o servidor diz que este dono pode conceder, com dependências possíveis", () => {
    expect(liberarTodas(CATALOGO, [], true)).toEqual([
      "ATENDIMENTO_PROPRIO_VER",
      "ATENDIMENTO_PROPRIO_INICIAR",
      "ESTOQUE_VISUALIZAR",
      "ESTOQUE_MOVIMENTAR",
      "VENDAS_REGISTRAR",
      "VENDAS_RECEBER",
    ]);
  });

  it("sem profissional ligado, deixa de fora a própria agenda", () => {
    expect(liberarTodas(CATALOGO, [], false)).toEqual(["ESTOQUE_VISUALIZAR", "ESTOQUE_MOVIMENTAR", "VENDAS_REGISTRAR", "VENDAS_RECEBER"]);
  });

  it("o que já estava concedido e continua aplicável fica, mesmo indisponível para conceder agora", () => {
    const antes: PermissaoIndividual[] = ["ESTOQUE_VISUALIZAR", "ESTOQUE_CONFERIR"];
    expect(liberarTodas(CATALOGO, antes, false)).toContain("ESTOQUE_CONFERIR");
  });
});

describe("resumo, grupos, busca e diferenças", () => {
  it("agrupa por área na ordem do servidor", () => {
    expect(gruposDoCatalogo(CATALOGO).map((g) => [g.area, g.itens.length])).toEqual([
      ["AGENDA_PROPRIA", 2],
      ["ESTOQUE", 3],
      ["VENDAS", 3],
    ]);
  });

  it("resumo por área, só com o marcado", () => {
    expect(resumoIndividual(CATALOGO, ["VENDAS_RECEBER", "ESTOQUE_VISUALIZAR"])).toEqual([
      "Estoque: rótulo estoque_visualizar",
      "Vendas: rótulo vendas_receber",
    ]);
    expect(resumoIndividual(CATALOGO, [])).toEqual([]);
  });

  it("busca pelo rótulo ou pela área, sem acento e sem caixa; a explicação não conta", () => {
    const catalogo = [
      item("VENDAS_REGISTRAR", "VENDAS", { label: "Registrar vendas", detail: "Não dá acesso ao estoque." }),
      item("ESTOQUE_VISUALIZAR", "ESTOQUE", { label: "Ver o estoque", detail: "Consulta saldos." }),
    ];
    expect(filtrarCatalogo(catalogo, "  ").map((c) => c.permission)).toEqual(["VENDAS_REGISTRAR", "ESTOQUE_VISUALIZAR"]);
    expect(filtrarCatalogo(catalogo, "SALDOS")).toEqual([]);
    expect(filtrarCatalogo(catalogo, "VER O").map((c) => c.permission)).toEqual(["ESTOQUE_VISUALIZAR"]);
    expect(filtrarCatalogo(catalogo, "vênda").map((c) => c.permission)).toEqual(["VENDAS_REGISTRAR"]);
    expect(filtrarCatalogo(catalogo, "estoque").map((c) => c.permission)).toEqual(["ESTOQUE_VISUALIZAR"]);
  });

  it("diferenças entre o acesso anterior e o escolhido", () => {
    expect(diferencas(CATALOGO, ["VENDAS_REGISTRAR", "ESTOQUE_VISUALIZAR"], ["VENDAS_RECEBER", "VENDAS_REGISTRAR"])).toEqual({
      entram: ["VENDAS_RECEBER"],
      saem: ["ESTOQUE_VISUALIZAR"],
    });
    expect(rotulosDe(CATALOGO, ["VENDAS_REGISTRAR", "ESTOQUE_VISUALIZAR"])).toEqual([
      "Rótulo ESTOQUE_VISUALIZAR",
      "Rótulo VENDAS_REGISTRAR",
    ]);
    expect(mesmoConjunto(["A", "B"], ["B", "A"])).toBe(true);
    expect(mesmoConjunto(["A"], ["A", "B"])).toBe(false);
  });
});

describe("cargo", () => {
  it("é só texto: vazio vira sem cargo, limitado a 40 caracteres", () => {
    expect(cargoParaEnvio("   ")).toBeNull();
    expect(cargoParaEnvio("  Caixa  ")).toBe("Caixa");
    expect(cargoParaEnvio("x".repeat(60))).toHaveLength(40);
  });

  it("sugestão para a conversão: o nome do perfil antigo, com o termo do segmento", () => {
    expect(cargoSugerido("GERENTE")).toBe("Gerente");
    expect(cargoSugerido("RECEPCIONISTA")).toBe("Recepcionista");
    expect(cargoSugerido("PROFISSIONAL", "Barbeiro")).toBe("Barbeiro");
    expect(cargoSugerido("DONO")).toBe("");
  });
});

describe("resposta da criação", () => {
  it("aceita a forma do servidor e recusa resposta com senha ou incompleta", () => {
    const ok = { created: true, membershipId: "m1", userId: "u1", username: "ana" };
    expect(ehAcessoIndividualCriado(ok)).toBe(true);
    expect(ehAcessoIndividualCriado({ ...ok, created: false })).toBe(true);
    expect(ehAcessoIndividualCriado({ ...ok, password: "x" })).toBe(false);
    expect(ehAcessoIndividualCriado({ ...ok, temporaryPassword: null })).toBe(false);
    expect(ehAcessoIndividualCriado({ ...ok, userId: undefined })).toBe(false);
    expect(ehAcessoIndividualCriado(null)).toBe(false);
  });
});

describe("três níveis (etapa 4)", () => {
  const NIVEIS: ItemDoCatalogoIndividual[] = [
    item("VENDAS_VISUALIZAR", "VENDAS"),
    item("VENDAS_CANCELAR", "VENDAS", { approvable: true }),
    item("VENDAS_ESTORNAR_RECEBIMENTO", "VENDAS", { approvable: true, requires: ["VENDAS_VISUALIZAR"] }),
    item("VENDAS_CANCELAR_AUTORIZAR", "VENDAS", { requires: ["VENDAS_CANCELAR", "VENDAS_VISUALIZAR"] }),
  ];

  it("somente com autorização traz as dependências permitidas e tira a ação das permitidas, com o autorizar", () => {
    const r = definirNivel(NIVEIS, ["VENDAS_VISUALIZAR", "VENDAS_CANCELAR", "VENDAS_CANCELAR_AUTORIZAR"], [], "VENDAS_CANCELAR", "AUTORIZACAO");
    expect(r).toEqual({ marcadas: ["VENDAS_VISUALIZAR"], comAutorizacao: ["VENDAS_CANCELAR"] });
    expect(nivelDaAcao("VENDAS_CANCELAR", r.marcadas, r.comAutorizacao)).toBe("AUTORIZACAO");
    const estorno = definirNivel(NIVEIS, [], [], "VENDAS_ESTORNAR_RECEBIMENTO", "AUTORIZACAO");
    expect(estorno).toEqual({ marcadas: ["VENDAS_VISUALIZAR"], comAutorizacao: ["VENDAS_ESTORNAR_RECEBIMENTO"] });
  });

  it("permitir tira de autorização; bloquear tira dos dois", () => {
    expect(definirNivel(NIVEIS, [], ["VENDAS_CANCELAR"], "VENDAS_CANCELAR", "PERMITIDA")).toEqual({ marcadas: ["VENDAS_CANCELAR"], comAutorizacao: [] });
    expect(definirNivel(NIVEIS, ["VENDAS_CANCELAR"], [], "VENDAS_CANCELAR", "BLOQUEADA")).toEqual({ marcadas: [], comAutorizacao: [] });
  });

  it("perder a dependência permitida tira a ação de autorização", () => {
    expect(ajustarAutorizacoes(NIVEIS, [], ["VENDAS_ESTORNAR_RECEBIMENTO", "VENDAS_CANCELAR"])).toEqual(["VENDAS_CANCELAR"]);
    expect(ajustarAutorizacoes(NIVEIS, ["VENDAS_CANCELAR"], ["VENDAS_CANCELAR"])).toEqual([]);
  });

  it("Liberar todas mantém o que está em autorização; o resumo marca o nível", () => {
    const marcadas = liberarTodas(NIVEIS, [], false, ["VENDAS_CANCELAR"]);
    expect(marcadas).toEqual(["VENDAS_VISUALIZAR", "VENDAS_ESTORNAR_RECEBIMENTO"]);
    expect(resumoIndividual(NIVEIS, marcadas, ["VENDAS_CANCELAR"])).toEqual([
      "Vendas: rótulo vendas_visualizar; rótulo vendas_cancelar (somente com autorização); rótulo vendas_estornar_recebimento",
    ]);
  });
});
