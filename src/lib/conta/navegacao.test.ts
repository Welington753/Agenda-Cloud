import { describe, expect, it } from "vitest";
import { gruposDaNavegacao, itemAtivo, itensDaNavegacao, itensDoDono, retornoDeComissoes, retornoDeRecebimentos, rotuloDoSino } from "./navegacao";

const DONO_COM_COMISSOES = { role: "DONO" as const, areas: ["AGENDA_VER", "COMISSOES_VER", "COMISSOES_CONFIGURAR"] };
const DONO_SEM_COMISSOES = { role: "DONO" as const, areas: ["AGENDA_VER", "RECEBIMENTOS_VER"] };

describe("itensDoDono", () => {
  it("as áreas na ordem pedida, todas da área real, nos endereços de antes", () => {
    expect(itensDoDono(DONO_COM_COMISSOES).map((i) => [i.href, i.rotulo])).toEqual([
      ["/conta/visao-geral", "Visão geral"],
      ["/conta/agendamentos", "Agenda"],
      ["/conta/configuracoes/profissionais", "Profissionais"],
      ["/conta/configuracoes/servicos", "Serviços"],
      ["/conta/clientes", "Clientes"],
      ["/conta/configuracoes/equipe", "Equipe e acessos"],
      ["/conta/comissoes", "Comissões"],
      ["/conta/configuracoes", "Configurações"],
    ]);
  });

  it("celular e computador usam a mesma lista: nenhuma área fica só no menu da conta", () => {
    const itens = itensDoDono({ ...DONO_COM_COMISSOES, areas: [...DONO_COM_COMISSOES.areas, "ESTOQUE_VER"] });
    // A barra do celular segue a ordem dos grupos, com todos os itens.
    expect(gruposDaNavegacao(itens).flatMap((g) => g.itens.map((i) => i.href)).sort()).toEqual(itens.map((i) => i.href).sort());
    expect(itens.every((i) => Object.keys(i).sort().join() === "href,rotulo")).toBe(true);
  });

  it("Comissões só com a área que o servidor dá a quem tem o recurso no plano", () => {
    expect(itensDoDono(DONO_SEM_COMISSOES).map((i) => i.rotulo)).not.toContain("Comissões");
    // Sem a lista de áreas (API anterior) a tela não presume o plano.
    expect(itensDoDono({ role: "DONO" }).map((i) => i.rotulo)).not.toContain("Comissões");
    expect(itensDoDono(null).map((i) => i.rotulo)).not.toContain("Comissões");
    // A área de configurar, sozinha, não abre a página das comissões apuradas.
    expect(itensDoDono({ role: "DONO", areas: ["COMISSOES_CONFIGURAR"] }).map((i) => i.rotulo)).not.toContain("Comissões");
  });

  it("na barbearia, Profissionais aparece como Barbeiros, no mesmo endereço", () => {
    const itens = itensDoDono({ ...DONO_SEM_COMISSOES, tenantCategory: "BARBERSHOP" });
    expect(itens.map((i) => [i.href, i.rotulo])).toContainEqual(["/conta/configuracoes/profissionais", "Barbeiros"]);
    expect(itens.map((i) => i.rotulo)).not.toContain("Profissionais");
    expect(itensDoDono({ ...DONO_SEM_COMISSOES, tenantCategory: "CLINIC" }).map((i) => i.rotulo)).toContain("Profissionais");
  });

  it("não há Personalização: ela só existe na demonstração", () => {
    expect(itensDoDono(DONO_COM_COMISSOES).map((i) => i.rotulo)).not.toContain("Personalização");
  });
});

describe("itensDaNavegacao", () => {
  it("dono com estabelecimento: o menu do dono", () => {
    expect(itensDaNavegacao({ comEstabelecimento: true, contexto: DONO_COM_COMISSOES })).toEqual(itensDoDono(DONO_COM_COMISSOES));
  });

  it("o gerente não ganha Visão geral nem Equipe e acessos, e o termo dele não muda", () => {
    const contexto = {
      role: "GERENTE" as const,
      areas: ["AGENDA_VER", "PROFISSIONAIS_VER"],
      tenantCategory: "BARBERSHOP",
    };
    expect(itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto }).map((i) => i.rotulo)).toEqual([
      "Agenda",
      "Profissionais",
      "Configurações",
    ]);
  });

  it("Visão geral no menu da equipe só com a permissão própria, e em primeiro", () => {
    const rotulos = (areas: string[]) =>
      itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: { role: "GERENTE", areas } }).map((i) => i.rotulo);
    expect(rotulos(["VISAO_GERAL"])).toEqual(["Visão geral", "Configurações"]);
    expect(rotulos(["AGENDA_VER", "VISAO_GERAL"])).toEqual(["Visão geral", "Agenda", "Configurações"]);
    expect(rotulos(["AGENDA_VER", "SOLICITACOES_VER", "RECEBIMENTOS_VER", "COMISSOES_VER"])).not.toContain("Visão geral");
  });

  it("Comissões no menu da equipe só com a consulta de todas (as próprias ficam em Minha agenda)", () => {
    const rotulos = (areas: string[]) =>
      itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: { role: "GERENTE", areas } }).map((i) => i.rotulo);
    const base = ["AGENDA_VER", "RECEBIMENTOS_VER", "PROFISSIONAIS_VER"];
    expect(rotulos([...base, "COMISSOES_VER"])).toEqual(["Agenda", "Recebimentos de atendimentos", "Profissionais", "Comissões", "Configurações"]);
    expect(rotulos(base)).not.toContain("Comissões");
    expect(rotulos(["AGENDA_PROPRIA_VER", "AGENDA_PROPRIA_COMISSOES"])).toEqual(["Minha agenda", "Configurações"]);
  });

  it("nenhum perfil ganha atalho para o portal da plataforma nem grupo próprio", () => {
    const perfis = ["dono", "gerente", "funcionario", "sem-area"] as const;
    for (const perfil of perfis) {
      const contexto = { role: "GERENTE" as const, areas: ["AGENDA_VER", "CLIENTES_VER"] };
      const itens = itensDaNavegacao({ comEstabelecimento: true, perfil, contexto });
      expect(itens.every((i) => i.href.startsWith("/conta/"))).toBe(true);
      expect(itens.map((i) => i.rotulo)).not.toContain("Portal da plataforma");
      expect(itens.every((i) => Object.keys(i).sort().join() === "href,rotulo")).toBe(true);
    }
  });

  it("sem estabelecimento, não há menu (nem para um proprietário da plataforma)", () => {
    expect(itensDaNavegacao({ comEstabelecimento: false })).toEqual([]);
  });
});

describe("itensDaNavegacao por perfil", () => {
  it("funcionário: Minha agenda e Configurações", () => {
    const itens = itensDaNavegacao({ comEstabelecimento: true, perfil: "funcionario" });
    expect(itens.map((i) => i.href)).toEqual(["/conta/minha-agenda", "/conta/configuracoes"]);
  });

  it("papel sem área: só Configurações; nenhuma área do dono", () => {
    const itens = itensDaNavegacao({ comEstabelecimento: true, perfil: "sem-area" });
    expect(itens.map((i) => i.href)).toEqual(["/conta/configuracoes"]);
  });
});

describe("itemAtivo", () => {
  it("a aba Solicitações mantém a Agenda ativa", () => {
    expect(itemAtivo("/conta/agendamentos/solicitacoes", "/conta/agendamentos")).toBe(true);
    expect(itemAtivo("/conta/agendamentos", "/conta/agendamentos")).toBe(true);
  });

  it("subpáginas de Configurações mantêm Configurações ativa", () => {
    expect(itemAtivo("/conta/configuracoes/perfil", "/conta/configuracoes")).toBe(true);
    expect(itemAtivo("/conta/configuracoes/notificacoes", "/conta/configuracoes")).toBe(true);
    expect(itemAtivo("/portal/estabelecimentos", "/conta/configuracoes")).toBe(false);
  });

  it("Serviços e Profissionais são áreas próprias, mesmo sob /conta/configuracoes", () => {
    expect(itemAtivo("/conta/configuracoes/profissionais/p1/horarios", "/conta/configuracoes")).toBe(false);
    expect(itemAtivo("/conta/configuracoes/profissionais/p1/horarios", "/conta/configuracoes/profissionais")).toBe(true);
    expect(itemAtivo("/conta/configuracoes/servicos", "/conta/configuracoes")).toBe(false);
    expect(itemAtivo("/conta/configuracoes/servicos", "/conta/configuracoes/servicos")).toBe(true);
  });

  it("Equipe e acessos é área própria; Comissões fica ativa com o período na busca", () => {
    expect(itemAtivo("/conta/configuracoes/equipe", "/conta/configuracoes")).toBe(false);
    expect(itemAtivo("/conta/configuracoes/equipe", "/conta/configuracoes/equipe")).toBe(true);
    expect(itemAtivo("/conta/comissoes", "/conta/comissoes")).toBe(true);
    expect(itemAtivo("/conta/minha-agenda/comissoes", "/conta/comissoes")).toBe(false);
  });

  it("para o dono, Recebimentos mantém Configurações ativa; para os outros perfis, não", () => {
    expect(itemAtivo("/conta/recebimentos", "/conta/configuracoes", "dono")).toBe(true);
    expect(itemAtivo("/conta/recebimentos/", "/conta/configuracoes", "dono")).toBe(true);
    expect(itemAtivo("/conta/recebimentos-x", "/conta/configuracoes", "dono")).toBe(false);
    // Só Configurações: nenhuma outra área do dono fica marcada junto.
    for (const item of itensDoDono({ role: "DONO", areas: ["COMISSOES_VER"] })) {
      expect(itemAtivo("/conta/recebimentos", item.href, "dono")).toBe(item.href === "/conta/configuracoes");
    }
    // O gerente tem o item Recebimentos: é ele que fica ativo.
    expect(itemAtivo("/conta/recebimentos", "/conta/configuracoes", "gerente")).toBe(false);
    expect(itemAtivo("/conta/recebimentos", "/conta/recebimentos", "gerente")).toBe(true);
    expect(itemAtivo("/conta/recebimentos", "/conta/configuracoes")).toBe(false);
  });

  it("o retorno de Recebimentos leva o dono a Configurações; os outros perfis ficam como antes", () => {
    expect(retornoDeRecebimentos("dono")).toEqual({ href: "/conta/configuracoes", rotulo: "Voltar para Configurações" });
    expect(retornoDeRecebimentos("gerente")).toEqual({ href: "/conta/visao-geral", rotulo: "Voltar ao Início" });
  });

  it("os retornos só falam em Visão geral para quem a abre", () => {
    const liberada = { role: "GERENTE" as const, areas: ["VISAO_GERAL", "RECEBIMENTOS_VER"] };
    expect(retornoDeComissoes("gerente", liberada).rotulo).toBe("Voltar à Visão geral");
    expect(retornoDeRecebimentos("gerente", liberada)).toEqual({ href: "/conta/visao-geral", rotulo: "Voltar à Visão geral" });
    expect(retornoDeComissoes("gerente", { role: "GERENTE", areas: ["COMISSOES_VER"] }).rotulo).toBe("Voltar ao Início");
    expect(retornoDeComissoes("dono")).toEqual({ href: "/conta/visao-geral", rotulo: "Voltar à Visão geral" });
    expect(retornoDeComissoes("gerente").rotulo).toBe("Voltar ao Início");
  });

  it("não confunde prefixos parecidos nem rota ausente", () => {
    expect(itemAtivo("/conta/clientes-antigos", "/conta/clientes")).toBe(false);
    expect(itemAtivo("/conta/agendamentos", "/conta/clientes")).toBe(false);
    expect(itemAtivo(null, "/conta")).toBe(false);
  });
});

describe("rotuloDoSino", () => {
  it("diz o número real de pendentes, e nada quando a lista não carregou", () => {
    expect(rotuloDoSino(null)).toBe("Notificações");
    expect(rotuloDoSino(0)).toBe("Notificações: nenhuma solicitação pendente");
    expect(rotuloDoSino(1)).toBe("Notificações: 1 solicitação pendente");
    expect(rotuloDoSino(7)).toBe("Notificações: 7 solicitações pendentes");
  });
});

describe("gruposDaNavegacao (menu lateral de dono e gerente, todos os temas)", () => {
  const resumo = (itens: Parameters<typeof gruposDaNavegacao>[0]) =>
    gruposDaNavegacao(itens).map((g) => [g.titulo, g.itens.map((i) => i.rotulo)]);

  it("dono: Visão geral sem título e três grupos na ordem aprovada", () => {
    expect(resumo(itensDoDono(DONO_COM_COMISSOES))).toEqual([
      [null, ["Visão geral"]],
      ["Atendimento", ["Agenda", "Clientes"]],
      ["Gestão do negócio", ["Profissionais", "Serviços", "Comissões"]],
      ["Administração", ["Equipe e acessos", "Configurações"]],
    ]);
  });

  it("não acrescenta item: sem Comissões no plano, o grupo segue sem ela; termo do segmento mantido", () => {
    const grupos = resumo(itensDoDono({ ...DONO_SEM_COMISSOES, tenantCategory: "BARBERSHOP" }));
    expect(grupos[2]).toEqual(["Gestão do negócio", ["Barbeiros", "Serviços"]]);
  });

  it("grupo sem item não aparece; mesmos itens e endereços da lista", () => {
    const gerente = itensDaNavegacao({
      comEstabelecimento: true,
      perfil: "gerente",
      contexto: { role: "GERENTE", areas: ["CLIENTES_VER"] },
    });
    expect(resumo(gerente)).toEqual([
      ["Atendimento", ["Clientes"]],
      ["Administração", ["Configurações"]],
    ]);
    const dono = itensDoDono(DONO_COM_COMISSOES);
    expect(gruposDaNavegacao(dono).flatMap((g) => g.itens).map((i) => i.href).sort()).toEqual(dono.map((i) => i.href).sort());
  });
});

describe("seção Estoque (adicional ESTOQUE)", () => {
  const ESTOQUE = ["Produtos", "Categorias", "Movimentações", "Conferência de estoque"];
  const resumo = (itens: Parameters<typeof gruposDaNavegacao>[0]) =>
    gruposDaNavegacao(itens).map((g) => [g.titulo, g.itens.map((i) => i.rotulo)]);

  it("dono com a área ESTOQUE_VER: grupo Estoque entre Gestão do negócio e Administração", () => {
    const itens = itensDoDono({ ...DONO_COM_COMISSOES, areas: [...DONO_COM_COMISSOES.areas, "ESTOQUE_VER", "ESTOQUE_GERENCIAR"] });
    expect(resumo(itens)).toEqual([
      [null, ["Visão geral"]],
      ["Atendimento", ["Agenda", "Clientes"]],
      ["Gestão do negócio", ["Profissionais", "Serviços", "Comissões"]],
      ["Estoque", ESTOQUE],
      ["Administração", ["Equipe e acessos", "Configurações"]],
    ]);
    expect(itens.filter((i) => ESTOQUE.includes(i.rotulo)).map((i) => i.href)).toEqual([
      "/conta/estoque/produtos",
      "/conta/estoque/categorias",
      "/conta/estoque/movimentacoes",
      "/conta/estoque/conferencia",
    ]);
  });

  it("sem a área (sem adicional, restrito ou API anterior), nada de Estoque", () => {
    expect(itensDoDono(DONO_COM_COMISSOES).map((i) => i.rotulo)).not.toContain("Produtos");
    expect(itensDoDono({ role: "DONO" }).map((i) => i.rotulo)).not.toContain("Produtos");
    expect(itensDoDono({ role: "DONO", areas: ["ESTOQUE_GERENCIAR"] }).map((i) => i.rotulo)).not.toContain("Produtos");
  });

  it("gerente: só com a área concedida; funcionário nunca", () => {
    const comEstoque = itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: { role: "GERENTE", areas: ["CLIENTES_VER", "ESTOQUE_VER"] } });
    expect(comEstoque.map((i) => i.rotulo)).toEqual(["Clientes", ...ESTOQUE, "Configurações"]);
    const semEstoque = itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: { role: "GERENTE", areas: ["CLIENTES_VER"] } });
    expect(semEstoque.map((i) => i.rotulo)).not.toContain("Produtos");
    const funcionario = itensDaNavegacao({ comEstabelecimento: true, perfil: "funcionario", contexto: { role: "PROFISSIONAL", areas: ["ESTOQUE_VER"] } });
    expect(funcionario.map((i) => i.rotulo)).not.toContain("Produtos");
  });

  it("item ativo nas subpáginas do estoque", () => {
    expect(itemAtivo("/conta/estoque/produtos", "/conta/estoque/produtos")).toBe(true);
    expect(itemAtivo("/conta/estoque/produtos", "/conta/estoque/categorias")).toBe(false);
  });
});

describe("grupo PDV e caixa (etapa 5)", () => {
  const resumo = (itens: Parameters<typeof gruposDaNavegacao>[0]) =>
    gruposDaNavegacao(itens).map((g) => [g.titulo, g.itens.map((i) => i.rotulo)]);

  it("dono com o controle de caixa ativo: Meu caixa, Balcão, Vendas e Caixas no grupo PDV, na ordem do protótipo", () => {
    const itens = itensDoDono({ ...DONO_COM_COMISSOES, areas: [...DONO_COM_COMISSOES.areas, "VENDAS_NOVA", "CAIXA_ATIVO", "CAIXA_MEU", "CAIXAS_VER"] });
    expect(resumo(itens)).toContainEqual(["PDV", ["Meu caixa", "Balcão", "Vendas", "Caixas"]]);
    expect(itens.find((i) => i.rotulo === "Balcão")?.href).toBe("/conta/balcao");
    expect(itens.filter((i) => ["Meu caixa", "Caixas"].includes(i.rotulo)).map((i) => i.href)).toEqual(["/conta/caixa", "/conta/caixas"]);
  });

  it("sem as áreas do caixa (controle desativado ou API anterior), nada de caixa", () => {
    const rotulos = itensDoDono({ ...DONO_COM_COMISSOES, areas: [...DONO_COM_COMISSOES.areas, "VENDAS_NOVA"] }).map((i) => i.rotulo);
    expect(rotulos).toContain("Vendas");
    expect(rotulos).toContain("Balcão");
    expect(rotulos).not.toContain("Meu caixa");
    expect(rotulos).not.toContain("Caixas");
  });

  it("gerente: Meu caixa com CAIXA_MEU; Caixas nunca, mesmo com a área (só o dono)", () => {
    const gerente = itensDaNavegacao({
      comEstabelecimento: true,
      perfil: "gerente",
      contexto: { role: "GERENTE", areas: ["VENDAS_NOVA", "CAIXA_ATIVO", "CAIXA_MEU", "CAIXAS_VER"] },
    });
    expect(resumo(gerente)).toContainEqual(["PDV", ["Meu caixa", "Balcão", "Vendas"]]);
  });

  it("venda digitada no grupo PDV, entre o Balcão e Vendas, só com VENDAS_DIGITAR", () => {
    const itens = itensDoDono({ ...DONO_COM_COMISSOES, areas: [...DONO_COM_COMISSOES.areas, "VENDAS_NOVA", "VENDAS_DIGITAR", "CAIXA_MEU", "CAIXAS_VER"] });
    expect(resumo(itens)).toContainEqual(["PDV", ["Meu caixa", "Balcão", "Venda digitada", "Vendas", "Caixas"]]);
    expect(itens.find((i) => i.rotulo === "Venda digitada")?.href).toBe("/conta/venda-digitada");
    const gerente = itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: { role: "GERENTE", areas: ["VENDAS_NOVA", "VENDAS_DIGITAR"] } });
    expect(resumo(gerente)).toContainEqual(["PDV", ["Balcão", "Venda digitada", "Vendas"]]);
  });

  it("A receber no grupo PDV, depois de Vendas, só com VENDAS_RECEBER (dono e gerente)", () => {
    const itens = itensDoDono({ ...DONO_COM_COMISSOES, areas: [...DONO_COM_COMISSOES.areas, "VENDAS_NOVA", "VENDAS_RECEBER", "CAIXA_MEU", "CAIXAS_VER"] });
    expect(resumo(itens)).toContainEqual(["PDV", ["Meu caixa", "Balcão", "Vendas", "A receber", "Caixas"]]);
    const gerente = itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: { role: "GERENTE", areas: ["VENDAS_RECEBER", "CAIXA_MEU"] } });
    expect(resumo(gerente)).toContainEqual(["PDV", ["Meu caixa", "A receber"]]);
    // Sem a lista de áreas (API anterior), a tela não presume o adicional.
    expect(itensDoDono({ role: "DONO" } as never).map((i) => i.rotulo)).not.toContain("A receber");
  });

  it("Balcão só com a nova venda: sem VENDAS_NOVA (adicional retirado ou sem concessão), só Vendas", () => {
    const soHistorico = itensDaNavegacao({ comEstabelecimento: true, perfil: "gerente", contexto: { role: "GERENTE", areas: ["VENDAS_HISTORICO"] } });
    expect(soHistorico.map((i) => i.rotulo)).toEqual(["Vendas", "Configurações"]);
    expect(itensDoDono({ ...DONO_COM_COMISSOES, areas: [...DONO_COM_COMISSOES.areas, "VENDAS_VER_TODAS"] }).map((i) => i.rotulo)).not.toContain("Balcão");
  });
});
