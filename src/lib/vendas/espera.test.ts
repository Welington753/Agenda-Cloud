import { describe, expect, it } from "vitest";
import type { ResultadoAcao } from "@/lib/administracao/api-contas";
import type { EsperaRetomada, MudancaDaEspera, ResumoDaEspera } from "@/lib/api/esperas-api";
import { avaliarCarrinho, type LinhaDoCarrinho } from "./carrinho";
import {
  avisoDeGuardada,
  camposDaEsperaDigitada,
  carrinhoDaEspera,
  corpoDaEsperaDeProdutos,
  corpoDaEsperaDigitada,
  detalheDaEspera,
  ehEsperaAlterada,
  ehEsperaInexistente,
  enderecoParaRetomar,
  esperaAberta,
  faixaDaRetomada,
  guardarCriaOutraEspera,
  mensagemDaEspera,
  pedidoDeGuardar,
  resumoDasMudancas,
  textoDaMudanca,
  tituloDaEspera,
} from "./espera";

type Recusa = Exclude<ResultadoAcao<unknown>, { tipo: "ok" }>;

const resumo = (extra: Partial<ResumoDaEspera> = {}): ResumoDaEspera => ({
  id: "d1",
  number: 3,
  kind: "PRODUTOS",
  version: 2,
  own: true,
  createdBy: { name: "Dina" },
  updatedBy: { name: "Dina" },
  createdAt: "2026-12-03T13:20:00.000Z",
  updatedAt: "2026-12-03T13:25:00.000Z",
  consumer: null,
  itemCount: 2,
  totalCents: 7000,
  description: null,
  ...extra,
});

const retomada = (extra: Partial<EsperaRetomada> = {}): EsperaRetomada => ({
  ...resumo(),
  consumer: { id: "c1", name: "Pedro", phoneLast4: "1234" },
  amountCents: null,
  lines: [
    {
      productId: "p1",
      name: "Pomada",
      unit: "UN",
      quantityMilli: 2000,
      savedSuggestedPriceCents: 3000,
      salePriceCents: 3200,
      manualPriceCents: null,
      visible: true,
      enough: true,
      category: { id: "cat", name: "Cabelo" },
      subcategory: null,
    },
    {
      productId: "p2",
      name: "Shampoo",
      unit: "ML",
      quantityMilli: 1500,
      savedSuggestedPriceCents: 1000,
      salePriceCents: 1000,
      manualPriceCents: 900,
      visible: true,
      enough: true,
      category: { id: "cat", name: "Cabelo" },
      subcategory: { id: "sub", name: "Lavagem" },
    },
  ],
  changes: [{ productId: "p1", name: "Pomada", code: "PRECO_ALTERADO", fromCents: 3000, toCents: 3200 }],
  ...extra,
});

const linha = (extra: Partial<LinhaDoCarrinho> = {}): LinhaDoCarrinho => ({
  productId: "p1",
  nome: "Pomada",
  unidade: "UN",
  sugeridoCentavos: 3000,
  quantidade: "2",
  preco: "30,00",
  aviso: null,
  ...extra,
});

describe("lista de esperas", () => {
  it("título: a própria só com o número; a de outra pessoa diz de quem é", () => {
    expect(tituloDaEspera({ number: 3, own: true, createdBy: { name: "Dina" } })).toBe("Espera 3");
    expect(tituloDaEspera({ number: 4, own: false, createdBy: "Vitor" })).toBe("Espera 4 · de Vitor");
  });

  it("detalhe: cliente, itens (ou a descrição da digitada) e total", () => {
    expect(detalheDaEspera(resumo())).toBe("Sem cliente · 2 itens · R$ 70,00");
    expect(detalheDaEspera(resumo({ itemCount: 1, consumer: { id: "c", name: "Ana" } }))).toBe("Ana · 1 item · R$ 70,00");
    expect(detalheDaEspera(resumo({ kind: "DIGITADA", itemCount: 0, description: "Corte", totalCents: 4500 }))).toBe("Sem cliente · Venda digitada · Corte · R$ 45,00");
    expect(detalheDaEspera(resumo({ totalCents: null }))).toBe("Sem cliente · 2 itens · sem total");
  });

  it("a espera aberta guarda a versão lida e quem guardou", () => {
    expect(esperaAberta(resumo())).toEqual({ id: "d1", number: 3, version: 2, kind: "PRODUTOS", own: true, createdBy: "Dina", createdAt: "2026-12-03T13:20:00.000Z" });
  });
});

describe("retomar no Balcão", () => {
  it("o carrinho volta com o preço sugerido ATUAL, o digitado quando o servidor o devolve e o aviso na linha", () => {
    const { linhas, lugares } = carrinhoDaEspera(retomada());
    expect(linhas).toEqual([
      { productId: "p1", nome: "Pomada", unidade: "UN", sugeridoCentavos: 3200, quantidade: "2", preco: "32,00", aviso: "O preço sugerido mudou de R$ 30,00 para R$ 32,00." },
      { productId: "p2", nome: "Shampoo", unidade: "ML", sugeridoCentavos: 1000, quantidade: "1,5", preco: "9,00", aviso: null },
    ]);
    expect(lugares).toEqual({ p1: { categoriaId: "cat", subcategoriaId: null }, p2: { categoriaId: "cat", subcategoriaId: "sub" } });
  });

  it("cada mudança em uma frase", () => {
    const m = (code: MudancaDaEspera["code"], extra: Partial<MudancaDaEspera> = {}) => textoDaMudanca({ productId: "p", name: "X", code, ...extra });
    expect(m("PRODUTO_INDISPONIVEL")).toBe("Não está mais disponível no Balcão: tire da venda.");
    expect(m("PRODUTO_PAUSADO_NO_PDV")).toBe("Retirado do PDV no Estoque: tire da venda para confirmar os outros itens.");
    expect(m("UNIDADE_ALTERADA")).toContain("unidade");
    expect(m("SALDO_INSUFICIENTE")).toBe("Saldo insuficiente para esta quantidade agora.");
    expect(m("PRECO_ALTERADO", { fromCents: 100, toCents: null })).toBe("O preço sugerido mudou de R$ 1,00 para sem preço.");
    expect(m("PRECO_DIGITADO_DESCARTADO", { fromCents: 900 })).toContain("não volta");
    expect(m("PRECO_DIGITADO_COM_AUTORIZACAO", { toCents: 900 })).toBe("Preço digitado (R$ 9,00): a confirmação pede nova autorização.");
  });

  it("o resumo conta produtos, não mudanças", () => {
    expect(resumoDasMudancas([])).toBeNull();
    const duas: MudancaDaEspera[] = [
      { productId: "p1", name: "A", code: "PRECO_ALTERADO" },
      { productId: "p1", name: "A", code: "SALDO_INSUFICIENTE" },
    ];
    expect(resumoDasMudancas(duas)).toBe("1 produto mudou desde a espera: veja o aviso na linha.");
    expect(resumoDasMudancas([...duas, { productId: "p2", name: "B", code: "PRODUTO_INDISPONIVEL" }])).toBe("2 produtos mudaram desde a espera: veja os avisos nas linhas.");
  });

  it("a faixa diz qual espera, de quando, e o que mudou", () => {
    const faixa = faixaDaRetomada(retomada({ own: false, createdBy: { name: "Vitor" } }));
    expect(faixa).toMatch(/^Retomada a Espera 3 · de Vitor \(guardada às \d{2}:\d{2}\)\. Confira disponibilidade e preços antes de confirmar\. 1 produto mudou/);
    expect(faixaDaRetomada(retomada({ changes: [] }))).not.toContain("mudou");
  });
});

describe("guardar", () => {
  it("produtos: as linhas que fecham, com o sugerido visto e o preço aplicado", () => {
    const avaliado = avaliarCarrinho([linha(), linha({ productId: "p2", nome: "Cera", sugeridoCentavos: 1000, quantidade: "1", preco: "8,00" })], true);
    expect(corpoDaEsperaDeProdutos(avaliado, "c1", "k1")).toEqual({
      kind: "PRODUTOS",
      requestKey: "k1",
      consumerId: "c1",
      items: [
        { productId: "p1", quantityMilli: 2000, expectedUnit: "UN", expectedSuggestedPriceCents: 3000, unitPriceCents: 3000 },
        { productId: "p2", quantityMilli: 1000, expectedUnit: "UN", expectedSuggestedPriceCents: 1000, unitPriceCents: 800 },
      ],
    });
  });

  it("produtos: carrinho vazio ou linha que não fecha não guarda", () => {
    expect(corpoDaEsperaDeProdutos(avaliarCarrinho([], true), null, "k")).toBeNull();
    expect(corpoDaEsperaDeProdutos(avaliarCarrinho([linha({ quantidade: "" })], true), null, "k")).toBeNull();
  });

  it("digitada: as regras da venda digitada", () => {
    expect(corpoDaEsperaDigitada({ valor: "45,90", descricao: " Corte ", consumerId: null }, "k")).toEqual({
      kind: "DIGITADA",
      requestKey: "k",
      consumerId: null,
      description: "Corte",
      amountCents: 4590,
    });
    expect(corpoDaEsperaDigitada({ valor: "", descricao: "", consumerId: null }, "k")).toBeNull();
  });

  it("sem espera aberta cria; com a aberta do mesmo tipo atualiza com a versão lida", () => {
    const corpo = corpoDaEsperaDigitada({ valor: "10", descricao: "", consumerId: null }, "k")!;
    expect(pedidoDeGuardar("t1", null, corpo)).toEqual({ caminho: "/tenants/t1/sales/drafts", metodo: "POST", corpo });
    const aberta = esperaAberta(resumo({ id: "d9", kind: "DIGITADA", version: 5 }));
    expect(pedidoDeGuardar("t1", aberta, corpo)).toEqual({ caminho: "/tenants/t1/sales/drafts/d9", metodo: "PUT", corpo: { ...corpo, expectedVersion: 5 } });
    // Espera aberta de outro tipo nunca é sobrescrita por este conteúdo.
    expect(pedidoDeGuardar("t1", esperaAberta(resumo()), corpo).metodo).toBe("POST");
  });

  it("o aviso diz que nada foi vendido", () => {
    expect(avisoDeGuardada(resumo(), false, "Carrinho")).toMatch(/^Carrinho guardado como Espera 3 às \d{2}:\d{2}\. Nada foi vendido nem baixado\.$/);
    expect(avisoDeGuardada(resumo(), false, "Venda digitada")).toMatch(/^Venda digitada guardada como Espera 3/);
    expect(avisoDeGuardada(resumo(), true, "Carrinho")).toMatch(/^Espera 3 atualizada às \d{2}:\d{2}\./);
  });
});

describe("retomar a venda digitada e voltar à tela certa", () => {
  it("valor, descrição e cliente", () => {
    const e = retomada({ kind: "DIGITADA", lines: [], changes: [], amountCents: 4590, description: "Corte" });
    expect(camposDaEsperaDigitada(e)).toEqual({ valor: "45,90", descricao: "Corte", cliente: { id: "c1", name: "Pedro", phoneLast4: "1234" } });
    expect(camposDaEsperaDigitada({ ...e, description: null, consumer: null }).descricao).toBe("");
  });

  it("a espera de outro tipo abre na tela dela", () => {
    const rotas = { balcao: "/conta/balcao", digitada: "/conta/venda-digitada" };
    expect(enderecoParaRetomar("DIGITADA", "d 1", rotas)).toBe("/conta/venda-digitada?espera=d%201");
    expect(enderecoParaRetomar("PRODUTOS", "d1", rotas)).toBe("/conta/balcao?espera=d1");
  });
});

describe("recusas da espera", () => {
  const alterada: Recusa = { tipo: "conflito", codigo: "ESPERA_ALTERADA", mensagem: "x", dados: null };
  const inexistente: Recusa = { tipo: "nao-encontrado", codigo: "ESPERA_NAO_ENCONTRADA", mensagem: "x" };

  it("pelo código, nunca pelo texto", () => {
    expect(ehEsperaAlterada(alterada)).toBe(true);
    expect(ehEsperaInexistente(inexistente)).toBe(true);
    expect(ehEsperaInexistente({ tipo: "nao-encontrado", mensagem: "Espera não encontrada." })).toBe(false);
    expect(ehEsperaAlterada({ tipo: "conflito", codigo: "PRECO_ALTERADO", mensagem: "Espera alterada", dados: null })).toBe(false);
  });

  it("alterada em outra tela: abrir a versão atual (ou conferir a lista, no descarte)", () => {
    expect(mensagemDaEspera(alterada, "confirmar")).toBe("Esta espera foi alterada em outra tela. Abra a versão atual para continuar.");
    expect(mensagemDaEspera(alterada, "descartar")).toContain("A lista foi atualizada");
  });

  it("já encerrada: diz o número e o que houve, sem prometer que repetir resolve", () => {
    const encerrada = (dados: unknown): Recusa => ({ tipo: "conflito", codigo: "ESPERA_ENCERRADA", mensagem: "x", dados });
    expect(mensagemDaEspera(encerrada({ number: 3, outcome: "CONCLUIDA" }), "guardar")).toBe("A Espera 3 já tinha sido guardada e depois foi concluída em venda, em outra tela.");
    expect(mensagemDaEspera(encerrada({ number: 4, outcome: "DESCARTADA" }), "guardar")).toBe("A Espera 4 já tinha sido guardada e depois foi descartada, em outra tela.");
    expect(mensagemDaEspera(encerrada(null), "guardar")).toBe("Esta espera já tinha sido guardada e depois foi encerrada, em outra tela.");
  });

  it("encerrada ou inexistente: outra espera só por botão próprio; alterada, não", () => {
    expect(guardarCriaOutraEspera({ tipo: "conflito", codigo: "ESPERA_ENCERRADA", mensagem: "x", dados: null })).toBe(true);
    expect(guardarCriaOutraEspera(inexistente)).toBe(true);
    expect(guardarCriaOutraEspera(alterada)).toBe(false);
    expect(guardarCriaOutraEspera({ tipo: "rede" })).toBe(false);
  });

  it("não existe mais: confirmar de novo registra venda nova", () => {
    expect(mensagemDaEspera(inexistente, "confirmar")).toContain("confirmar agora registra uma venda nova");
    expect(mensagemDaEspera(inexistente, "guardar")).not.toContain("Guardar de novo");
    expect(mensagemDaEspera(inexistente, "retomar")).toBe("Esta espera não existe mais: pode ter sido concluída ou descartada em outra tela.");
  });

  it("outras recusas ficam com a mensagem de sempre", () => {
    expect(mensagemDaEspera({ tipo: "conflito", codigo: "CHAVE_REUTILIZADA", mensagem: "x", dados: null }, "guardar")).toContain("Recarregue a página");
    expect(mensagemDaEspera({ tipo: "rede" }, "guardar")).toBeNull();
    expect(mensagemDaEspera({ tipo: "nao-encontrado", mensagem: "Produto não encontrado." }, "guardar")).toBeNull();
  });
});
