import { describe, expect, it } from "vitest";
import { inicioDoPerfil, paginaForaDoEstabelecimento, perfilDoPapel, redirecionamentoDoPerfil, temArea } from "./papel";
import { acessoVencido } from "@/lib/api/auth-api";
import { itensDaNavegacao } from "./navegacao";

describe("perfil da área real por papel", () => {
  it("DONO opera, PROFISSIONAL é funcionário, GERENTE tem as áreas concedidas, os demais não têm área", () => {
    expect(perfilDoPapel("DONO")).toBe("dono");
    expect(perfilDoPapel("PROFISSIONAL")).toBe("funcionario");
    expect(perfilDoPapel("GERENTE")).toBe("gerente");
    expect(perfilDoPapel("RECEPCIONISTA")).toBe("recepcionista");
    expect(perfilDoPapel(null)).toBe("sem-area");
  });

  it("cada perfil começa na sua página", () => {
    expect(inicioDoPerfil("dono")).toBe("/conta/visao-geral");
    expect(inicioDoPerfil("funcionario")).toBe("/conta/minha-agenda");
    expect(inicioDoPerfil("sem-area")).toBe("/conta/configuracoes");
  });
});

describe("redirecionamentoDoPerfil", () => {
  it("o funcionário que abre a operação do dono pelo endereço vai para a própria agenda", () => {
    for (const caminho of [
      "/conta/visao-geral",
      "/conta/agendamentos",
      "/conta/agendamentos/solicitacoes",
      "/conta/clientes",
    ]) {
      expect(redirecionamentoDoPerfil("funcionario", caminho), caminho).toBe("/conta/minha-agenda");
    }
    expect(redirecionamentoDoPerfil("funcionario", "/conta/minha-agenda")).toBeNull();
    expect(redirecionamentoDoPerfil("funcionario", "/conta")).toBeNull();
  });

  it("configurações do estabelecimento levam o funcionário às configurações dele", () => {
    for (const caminho of [
      "/conta/configuracoes/estabelecimento",
      "/conta/configuracoes/servicos/",
      "/conta/configuracoes/profissionais/abc/horarios",
      "/conta/configuracoes/equipe",
      "/conta/configuracoes/notificacoes",
    ]) {
      expect(redirecionamentoDoPerfil("funcionario", caminho), caminho).toBe("/conta/configuracoes");
      expect(redirecionamentoDoPerfil("sem-area", caminho), caminho).toBe("/conta/configuracoes");
      expect(redirecionamentoDoPerfil("dono", caminho), caminho).toBeNull();
    }
  });

  it("configurações pessoais valem para todos", () => {
    for (const perfil of ["dono", "funcionario", "sem-area"] as const) {
      for (const caminho of ["/conta/configuracoes", "/conta/configuracoes/aparencia", "/conta/configuracoes/perfil"]) {
        expect(redirecionamentoDoPerfil(perfil, caminho), `${perfil} ${caminho}`).toBeNull();
      }
    }
  });

  it("o dono não usa a agenda de funcionário; o resto continua dele", () => {
    expect(redirecionamentoDoPerfil("dono", "/conta/minha-agenda")).toBe("/conta/agendamentos");
    expect(redirecionamentoDoPerfil("dono", "/conta/agendamentos/solicitacoes")).toBeNull();
    expect(redirecionamentoDoPerfil("dono", "/conta/agendamentos")).toBeNull();
  });

  it("páginas comuns valem para todos", () => {
    for (const perfil of ["dono", "funcionario", "sem-area"] as const) {
      for (const caminho of ["/conta", "/conta/selecionar-estabelecimento"]) {
        expect(redirecionamentoDoPerfil(perfil, caminho)).toBeNull();
      }
    }
    expect(redirecionamentoDoPerfil("sem-area", "/conta/agendamentos")).toBe("/conta/configuracoes");
    expect(redirecionamentoDoPerfil("sem-area", "/conta/minha-agenda")).toBe("/conta/configuracoes");
  });
});

describe("gerente: só as áreas que o servidor liberou", () => {
  const gerente = (areas: string[]) => ({ role: "GERENTE" as const, areas });

  it("sem área nenhuma: só Configurações; um gerente antigo sem a lista também", () => {
    expect(inicioDoPerfil("gerente", gerente([]))).toBe("/conta/configuracoes");
    expect(temArea({ role: "GERENTE" }, "AGENDA_VER")).toBe(false);
    expect(redirecionamentoDoPerfil("gerente", "/conta/agendamentos", gerente([]))).toBe("/conta/configuracoes");
    expect(
      itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: gerente([]) }).map((i) => i.rotulo),
    ).toEqual(["Configurações"]);
  });

  it("menu e começo seguem as áreas; a URL de uma área não concedida leva ao começo", () => {
    const g = gerente(["AGENDA_VER", "PROFISSIONAIS_VER", "SOLICITACOES_VER", "RECEBIMENTOS_VER", "AGENDA_PROPRIA_VER"]);
    expect(inicioDoPerfil("gerente", g)).toBe("/conta/agendamentos");
    const itens = itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: g });
    expect(itens.map((i) => i.rotulo)).toEqual(["Agenda", "Minha agenda", "Recebimentos de atendimentos", "Profissionais", "Configurações"]);
    for (const livre of ["/conta/agendamentos", "/conta/agendamentos/solicitacoes", "/conta/recebimentos", "/conta/minha-agenda"]) {
      expect(redirecionamentoDoPerfil("gerente", livre, g), livre).toBeNull();
    }
    for (const fechada of [
      "/conta/visao-geral",
      "/conta/clientes",
      "/conta/configuracoes/servicos",
      "/conta/configuracoes/equipe",
      "/conta/configuracoes/estabelecimento",
    ]) {
      expect(redirecionamentoDoPerfil("gerente", fechada, g), fechada).toBe("/conta/agendamentos");
    }
    // Personais continuam de todos.
    expect(redirecionamentoDoPerfil("gerente", "/conta/configuracoes/perfil", g)).toBeNull();
  });

  it("só solicitações: o item próprio no menu, e a agenda geral fica fechada", () => {
    const g = gerente(["SOLICITACOES_VER"]);
    expect(inicioDoPerfil("gerente", g)).toBe("/conta/agendamentos/solicitacoes");
    expect(redirecionamentoDoPerfil("gerente", "/conta/agendamentos/solicitacoes", g)).toBeNull();
    expect(redirecionamentoDoPerfil("gerente", "/conta/agendamentos", g)).toBe("/conta/agendamentos/solicitacoes");
    expect(
      itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: g }).map((i) => i.rotulo),
    ).toEqual(["Solicitações", "Configurações"]);
  });
});

describe("Visão geral delegada", () => {
  const g = (areas: string[]) => ({ role: "GERENTE" as const, areas });
  it("abre só com VISAO_GERAL; sem ela, vai para o começo da pessoa", () => {
    expect(redirecionamentoDoPerfil("gerente", "/conta/visao-geral", g(["VISAO_GERAL"]))).toBeNull();
    expect(redirecionamentoDoPerfil("gerente", "/conta/visao-geral", g(["AGENDA_VER", "RECEBIMENTOS_VER"]))).toBe("/conta/agendamentos");
    expect(redirecionamentoDoPerfil("funcionario", "/conta/visao-geral")).toBe("/conta/minha-agenda");
    expect(redirecionamentoDoPerfil("gerente", "/conta/agendamentos", g(["VISAO_GERAL"]))).toBe("/conta/visao-geral");
  });

  it("não muda onde a pessoa já começava", () => {
    expect(inicioDoPerfil("gerente", g(["VISAO_GERAL", "ESTOQUE_VER"]))).toBe(inicioDoPerfil("gerente", g(["ESTOQUE_VER"])));
    expect(inicioDoPerfil("gerente", g(["VISAO_GERAL"]))).toBe("/conta/visao-geral");
  });
});

describe("comissões de todos: acesso pelo endereço", () => {
  it("abre só com COMISSOES_VER; quem vê as próprias ou já perdeu a consulta vai para o começo dele", () => {
    const g = (areas: string[]) => ({ role: "GERENTE" as const, areas });
    expect(redirecionamentoDoPerfil("gerente", "/conta/comissoes", g(["AGENDA_VER", "COMISSOES_VER"]))).toBeNull();
    expect(redirecionamentoDoPerfil("gerente", "/conta/comissoes", g(["AGENDA_VER"]))).toBe("/conta/agendamentos");
    const proprias = g(["AGENDA_PROPRIA_VER", "AGENDA_PROPRIA_COMISSOES"]);
    expect(redirecionamentoDoPerfil("gerente", "/conta/comissoes", proprias)).toBe("/conta/minha-agenda");
    expect(redirecionamentoDoPerfil("gerente", "/conta/minha-agenda/comissoes", proprias)).toBeNull();
    expect(redirecionamentoDoPerfil("funcionario", "/conta/comissoes")).toBe("/conta/minha-agenda");
  });
});

describe("acesso do estabelecimento vencido", () => {
  it("só o bloqueio informado pelo servidor conta; API anterior (sem a validade) não vence", () => {
    expect(acessoVencido({ access: { state: "EXPIRED", blocked: true, validUntil: null, expiredAt: null, expiredKind: "TRIAL" } })).toBe(true);
    expect(acessoVencido({ access: { state: "PAID", blocked: false, validUntil: null, expiredAt: null, expiredKind: null } })).toBe(false);
    expect(acessoVencido({})).toBe(false);
    expect(acessoVencido(null)).toBe(false);
  });

  it("continuam abertas: escolha de estabelecimento e configurações pessoais", () => {
    for (const aberta of ["/conta/selecionar-estabelecimento", "/conta/configuracoes/perfil", "/conta/configuracoes"]) {
      expect(paginaForaDoEstabelecimento(aberta)).toBe(true);
    }
    for (const doEstabelecimento of ["/conta", "/conta/agendamentos", "/conta/clientes", "/conta/recebimentos", "/conta/visao-geral", "/conta/configuracoes/estabelecimento", "/conta/configuracoes/equipe"]) {
      expect(paginaForaDoEstabelecimento(doEstabelecimento)).toBe(false);
    }
  });
});

describe("estoque: acesso pelo endereço", () => {
  it("gerente com ESTOQUE_VER fica; sem a área, vai para o começo dele; o funcionário vai para a própria agenda", () => {
    const comEstoque = { role: "GERENTE" as const, areas: ["CLIENTES_VER", "ESTOQUE_VER"] };
    const semEstoque = { role: "GERENTE" as const, areas: ["CLIENTES_VER"] };
    for (const caminho of ["/conta/estoque/produtos", "/conta/estoque/conferencia"]) {
      expect(redirecionamentoDoPerfil("gerente", caminho, comEstoque), caminho).toBeNull();
      expect(redirecionamentoDoPerfil("gerente", caminho, semEstoque), caminho).toBe("/conta/clientes");
      expect(redirecionamentoDoPerfil("funcionario", caminho), caminho).toBe("/conta/minha-agenda");
    }
  });

  it("gerente só com estoque começa por ele", () => {
    expect(inicioDoPerfil("gerente", { role: "GERENTE", areas: ["ESTOQUE_VER"] })).toBe("/conta/estoque");
  });
});

describe("vendas no menu e no começo", () => {
  const recepcionista = (areas: string[]) => ({ role: "RECEPCIONISTA" as const, areas });

  it("recepcionista com vendas: começa no Balcão e só abre o Balcão, Vendas, A receber e as configurações pessoais", () => {
    const r = recepcionista(["VENDAS_NOVA", "VENDAS_HISTORICO", "VENDAS_RECEBER"]);
    expect(inicioDoPerfil("recepcionista", r)).toBe("/conta/balcao");
    expect(itensDaNavegacao({ comEstabelecimento: true, perfil: "recepcionista", contexto: r }).map((i) => i.href)).toEqual([
      "/conta/balcao",
      "/conta/vendas",
      "/conta/a-receber",
      "/conta/configuracoes",
    ]);
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/a-receber", r)).toBeNull();
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/balcao", r)).toBeNull();
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/vendas", r)).toBeNull();
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/vendas/abc", r)).toBeNull();
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/configuracoes/perfil", r)).toBeNull();
    for (const fechada of ["/conta/estoque/produtos", "/conta/clientes", "/conta/agendamentos", "/conta/recebimentos", "/conta/visao-geral"]) {
      expect(redirecionamentoDoPerfil("recepcionista", fechada, r), fechada).toBe("/conta/balcao");
    }
    // Sem a nova venda (adicional retirado), começa em Vendas e o Balcão fecha.
    const semNova = recepcionista(["VENDAS_HISTORICO"]);
    expect(inicioDoPerfil("recepcionista", semNova)).toBe("/conta/vendas");
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/balcao", semNova)).toBe("/conta/vendas");
  });

  it("venda digitada: só com VENDAS_DIGITAR, logo depois do Balcão; sem ela, o endereço fecha", () => {
    const r = recepcionista(["VENDAS_NOVA", "VENDAS_DIGITAR", "VENDAS_HISTORICO"]);
    expect(itensDaNavegacao({ comEstabelecimento: true, perfil: "recepcionista", contexto: r }).map((i) => i.href)).toEqual([
      "/conta/balcao",
      "/conta/venda-digitada",
      "/conta/vendas",
      "/conta/configuracoes",
    ]);
    expect(inicioDoPerfil("recepcionista", r)).toBe("/conta/balcao");
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/venda-digitada", r)).toBeNull();
    const semDigitar = recepcionista(["VENDAS_NOVA", "VENDAS_HISTORICO"]);
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/venda-digitada", semDigitar)).toBe("/conta/balcao");
    expect(itensDaNavegacao({ comEstabelecimento: true, perfil: "recepcionista", contexto: semDigitar }).map((i) => i.href)).not.toContain(
      "/conta/venda-digitada",
    );
    // Gerente: a página abre com a área; sem ela, volta ao começo dele.
    const g = { role: "GERENTE" as const, areas: ["CLIENTES_VER", "VENDAS_NOVA", "VENDAS_DIGITAR", "VENDAS_HISTORICO"] };
    expect(redirecionamentoDoPerfil("gerente", "/conta/venda-digitada", g)).toBeNull();
    expect(redirecionamentoDoPerfil("gerente", "/conta/venda-digitada", { ...g, areas: ["CLIENTES_VER"] })).toBe("/conta/clientes");
    // Dono sem a área (restrição do portal ou adicional retirado): sem o item.
    const dono = itensDaNavegacao({ comEstabelecimento: true, perfil: "dono", contexto: { role: "DONO", areas: ["VENDAS_NOVA", "VENDAS_HISTORICO"] } });
    expect(dono.map((i) => i.rotulo)).not.toContain("Venda digitada");
  });

  it("quem só recebe: começa em A receber, abre o detalhe de uma venda e nada mais de vendas", () => {
    for (const [perfil, role] of [["gerente", "GERENTE"], ["recepcionista", "RECEPCIONISTA"]] as const) {
      const c = { role, areas: ["VENDAS_RECEBER", "VENDAS_RECEBER_OUTRAS"] };
      expect(inicioDoPerfil(perfil, c), perfil).toBe("/conta/a-receber");
      expect(itensDaNavegacao({ comEstabelecimento: true, perfil, contexto: c }).map((i) => i.rotulo), perfil).toEqual(["A receber", "Configurações"]);
      expect(redirecionamentoDoPerfil(perfil, "/conta/a-receber", c), perfil).toBeNull();
      expect(redirecionamentoDoPerfil(perfil, "/conta/vendas/abc", c), perfil).toBeNull();
      for (const fechada of ["/conta/vendas", "/conta/vendas/", "/conta/balcao", "/conta/venda-digitada", "/conta/clientes", "/conta/recebimentos", "/conta/caixas"]) {
        expect(redirecionamentoDoPerfil(perfil, fechada, c), `${perfil} ${fechada}`).toBe("/conta/a-receber");
      }
      // Sem receber, A receber e o detalhe fecham.
      const sem = { role, areas: [] as string[] };
      expect(redirecionamentoDoPerfil(perfil, "/conta/a-receber", sem), perfil).toBe("/conta/configuracoes");
      expect(redirecionamentoDoPerfil(perfil, "/conta/vendas/abc", sem), perfil).toBe("/conta/configuracoes");
    }
  });

  it("recepcionista sem concessão: só Configurações", () => {
    const r = recepcionista([]);
    expect(inicioDoPerfil("recepcionista", r)).toBe("/conta/configuracoes");
    expect(itensDaNavegacao({ comEstabelecimento: true, perfil: "recepcionista", contexto: r }).map((i) => i.href)).toEqual(["/conta/configuracoes"]);
    expect(redirecionamentoDoPerfil("recepcionista", "/conta/vendas", r)).toBe("/conta/configuracoes");
  });

  it("depois da retirada do adicional, a manutenção mantém Vendas no menu", () => {
    const r = recepcionista(["VENDAS_HISTORICO", "VENDAS_RECEBER"]);
    expect(itensDaNavegacao({ comEstabelecimento: true, perfil: "recepcionista", contexto: r }).map((i) => i.rotulo)).toContain("Vendas");
  });

  it("gerente com vendas: Vendas no menu, depois de Clientes", () => {
    const g = { role: "GERENTE" as const, areas: ["CLIENTES_VER", "VENDAS_VER_TODAS", "RECEBIMENTOS_VER"] };
    expect(itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: g }).map((i) => i.rotulo)).toEqual([
      "Clientes",
      "Vendas",
      "Recebimentos de atendimentos",
      "Configurações",
    ]);
    expect(redirecionamentoDoPerfil("gerente", "/conta/vendas", g)).toBeNull();
    const semVendas = { role: "GERENTE" as const, areas: ["CLIENTES_VER"] };
    expect(redirecionamentoDoPerfil("gerente", "/conta/vendas", semVendas)).toBe("/conta/clientes");
  });

  it("dono: Vendas só com uma área de vendas na sessão; sem a lista (API anterior), não entra", () => {
    const com = itensDaNavegacao({ comEstabelecimento: true, perfil: "dono", contexto: { role: "DONO", areas: ["VENDAS_NOVA", "VENDAS_HISTORICO"] } });
    expect(com.map((i) => i.rotulo)).toContain("Vendas");
    const sem = itensDaNavegacao({ comEstabelecimento: true, perfil: "dono", contexto: { role: "DONO", areas: [] } });
    expect(sem.map((i) => i.rotulo)).not.toContain("Vendas");
    const antiga = itensDaNavegacao({ comEstabelecimento: true, perfil: "dono", contexto: { role: "DONO" } });
    expect(antiga.map((i) => i.rotulo)).not.toContain("Vendas");
  });
});
