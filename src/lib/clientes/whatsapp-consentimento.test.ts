import { describe, expect, it } from "vitest";
import type { ConsentimentoDoWhatsapp, EventoDoWhatsapp } from "@/lib/api/consumers-whatsapp-api";
import {
  AVISO_ENVIO_DESLIGADO,
  apresentacaoDaSituacao,
  avisoDoEnvio,
  avisoDoNumeroCompartilhado,
  declaracaoDaNovaAutorizacao,
  declaracaoDoAceite,
  descricaoDoEvento,
  mensagemFalhaWhatsapp,
  mostrarAvisoDeNumeroNovo,
  nomeDoEstabelecimento,
  perguntaDaRetirada,
  podeRegistrarAceite,
  podeRegistrarRetirada,
  rotuloDaOrigem,
} from "./whatsapp-consentimento";

const EM = "2026-12-10T15:00:00.000Z";
const FUSO = "America/Sao_Paulo";

function evento(e: Partial<EventoDoWhatsapp> = {}): EventoDoWhatsapp {
  return { id: "1", tipo: "OPT_IN", origem: "AGENDAMENTO_PUBLICO", em: EM, registradoPor: null, ...e };
}

function consentimento(c: Partial<ConsentimentoDoWhatsapp> = {}): ConsentimentoDoWhatsapp {
  return {
    situacao: "SEM_REGISTRO",
    atual: null,
    cadastrosComOMesmoNumero: 1,
    historico: [],
    totalNoHistorico: 0,
    updatedAt: EM,
    envioAutomaticoAtivo: false,
    ...c,
  };
}

// Frases que não podem aparecer enquanto o envio estiver desligado.
const PROMESSA = /foi enviad|será enviad|vai receber|vai chegar|chegará|receberá/i;

describe("rotuloDaOrigem", () => {
  it("traduz cada origem conhecida", () => {
    expect(rotuloDaOrigem("AGENDAMENTO_PUBLICO")).toBe("agendamento online");
    expect(rotuloDaOrigem("ESTABELECIMENTO_PRESENCIAL")).toBe("pessoalmente");
    expect(rotuloDaOrigem("ESTABELECIMENTO_TELEFONE")).toBe("por telefone");
    expect(rotuloDaOrigem("ESTABELECIMENTO_MENSAGEM")).toBe("por mensagem");
    expect(rotuloDaOrigem("ESTABELECIMENTO_RETOMADA_TELEFONE")).toBe("nova autorização, por telefone");
    expect(rotuloDaOrigem("ESTABELECIMENTO_RETIRADA")).toBe("pedido registrado pelo estabelecimento");
  });

  it("origem desconhecida não quebra a tela", () => {
    expect(rotuloDaOrigem("WEBHOOK_SAIR")).toBe("outra origem");
    expect(rotuloDaOrigem("ESTABELECIMENTO_FAX")).toBe("outra origem");
    expect(rotuloDaOrigem("ESTABELECIMENTO_RETOMADA_FAX")).toBe("outra origem");
  });
});

describe("apresentacaoDaSituacao (T2)", () => {
  it("autorizado: selo de sucesso, data no fuso, origem e quem registrou", () => {
    const a = apresentacaoDaSituacao(
      consentimento({ situacao: "AUTORIZADO", atual: evento({ origem: "ESTABELECIMENTO_TELEFONE", registradoPor: "Recepção" }) }),
      FUSO,
    );
    expect(a.selo).toBe("Autorizado");
    expect(a.cor).toBe("sucesso");
    expect(a.frase).toBe("Autorizou receber confirmação e lembretes pelo WhatsApp em 10/12/2026 (por telefone, registrado por Recepção).");
  });

  it("retirado: selo de aviso e frase de que nada é enviado", () => {
    const a = apresentacaoDaSituacao(
      consentimento({ situacao: "RETIRADO", atual: evento({ tipo: "OPT_OUT", origem: "ESTABELECIMENTO_RETIRADA" }) }),
      FUSO,
    );
    expect(a.selo).toBe("Pediu para parar");
    expect(a.cor).toBe("aviso");
    expect(a.frase).toContain("Mensagens automáticas não são enviadas a este número.");
  });

  it("sem registro e sem telefone: neutros", () => {
    expect(apresentacaoDaSituacao(consentimento()).cor).toBe("neutro");
    expect(apresentacaoDaSituacao(consentimento({ situacao: "SEM_TELEFONE" })).selo).toBe("Sem telefone");
  });

  it("nenhuma situação promete envio", () => {
    for (const situacao of ["AUTORIZADO", "RETIRADO", "SEM_REGISTRO", "SEM_TELEFONE"] as const) {
      const c = consentimento({ situacao, atual: situacao === "RETIRADO" ? evento({ tipo: "OPT_OUT" }) : evento() });
      expect(apresentacaoDaSituacao(c, FUSO).frase).not.toMatch(PROMESSA);
    }
  });
});

describe("avisos", () => {
  it("envio desligado: aviso fixo sem promessa; ligado: nada", () => {
    expect(avisoDoEnvio({ envioAutomaticoAtivo: false })).toBe(AVISO_ENVIO_DESLIGADO);
    expect(AVISO_ENVIO_DESLIGADO).not.toMatch(PROMESSA);
    expect(avisoDoEnvio({ envioAutomaticoAtivo: true })).toBeNull();
  });

  it("número compartilhado só com mais de um cadastro", () => {
    expect(avisoDoNumeroCompartilhado(1)).toBeNull();
    expect(avisoDoNumeroCompartilhado(3)).toBe("Vale para os 3 cadastros com este número.");
  });

  it("T6 só quando o telefone mudou e o número novo está sem registro", () => {
    const sem = consentimento();
    expect(mostrarAvisoDeNumeroNovo("11 91111-1111", "11 92222-2222", sem)).toBe(true);
    expect(mostrarAvisoDeNumeroNovo("11 91111-1111", "11 91111-1111", sem)).toBe(false);
    expect(mostrarAvisoDeNumeroNovo(null, "11 92222-2222", sem)).toBe(false);
    expect(mostrarAvisoDeNumeroNovo("11 91111-1111", null, sem)).toBe(false);
    expect(mostrarAvisoDeNumeroNovo("11 91111-1111", "11 92222-2222", consentimento({ situacao: "AUTORIZADO", atual: evento() }))).toBe(false);
  });
});

describe("declarações (T3, T4, T5)", () => {
  it("aceite cita o canal escolhido e o estabelecimento", () => {
    expect(declaracaoDoAceite("PRESENCIAL", "Studio Lua")).toBe(
      "Confirmo que o cliente aceitou, pessoalmente, receber pelo WhatsApp a confirmação e os lembretes de agendamentos do Studio Lua.",
    );
    expect(declaracaoDoAceite(null, "Studio Lua")).toContain("pelo canal escolhido acima");
  });

  it("nova autorização cita a data da retirada", () => {
    expect(declaracaoDaNovaAutorizacao("01/12/2026", "MENSAGEM", "Studio Lua")).toContain("pediu para parar em 01/12/2026");
    expect(declaracaoDaNovaAutorizacao("01/12/2026", "MENSAGEM", "Studio Lua")).toContain("por mensagem");
  });

  it("retirada pergunta antes de registrar", () => {
    expect(perguntaDaRetirada("Studio Lua")).toBe(
      "Registrar que o cliente pediu para não receber mais mensagens automáticas do Studio Lua?",
    );
  });
});

describe("descricaoDoEvento", () => {
  it("título pelo tipo, detalhe com origem e autor", () => {
    expect(descricaoDoEvento(evento({ tipo: "OPT_OUT", origem: "ESTABELECIMENTO_RETIRADA", registradoPor: "Ana" }))).toEqual({
      titulo: "Pediu para parar",
      detalhe: "pedido registrado pelo estabelecimento · registrado por Ana",
    });
    expect(descricaoDoEvento(evento())).toEqual({ titulo: "Autorizou", detalhe: "agendamento online" });
  });
});

describe("permissões (D6): a tela só esconde, quem recusa é a API", () => {
  it("aceite só com CLIENTES_GERENCIAR", () => {
    expect(podeRegistrarAceite({ role: "GERENTE", areas: ["CLIENTES_GERENCIAR"] })).toBe(true);
    expect(podeRegistrarAceite({ role: "GERENTE", areas: ["CLIENTES_VER"] })).toBe(false);
    expect(podeRegistrarAceite(null)).toBe(false);
  });

  it("retirada com consulta ou gestão de clientes", () => {
    expect(podeRegistrarRetirada({ role: "GERENTE", areas: ["CLIENTES_VER"] })).toBe(true);
    expect(podeRegistrarRetirada({ role: "GERENTE", areas: ["CLIENTES_GERENCIAR"] })).toBe(true);
    expect(podeRegistrarRetirada({ role: "GERENTE", areas: ["AGENDA_VER"] })).toBe(false);
  });
});

describe("nomeDoEstabelecimento", () => {
  it("unidade, depois estabelecimento, depois o genérico", () => {
    expect(nomeDoEstabelecimento({ tenantName: "Rede", unit: { id: "u", name: " Centro " } } as never)).toBe("Centro");
    expect(nomeDoEstabelecimento({ tenantName: "Rede", unit: null } as never)).toBe("Rede");
    expect(nomeDoEstabelecimento(null)).toBe("estabelecimento");
  });
});

describe("mensagemFalhaWhatsapp", () => {
  it("cada code tem a sua mensagem", () => {
    expect(mensagemFalhaWhatsapp({ tipo: "retirada_anterior", mensagem: null, retirada: null })).toContain("nova autorização");
    expect(mensagemFalhaWhatsapp({ tipo: "retirada_alterada", mensagem: null, retirada: null })).toContain("mudou");
    expect(mensagemFalhaWhatsapp({ tipo: "sem_telefone", mensagem: null })).toContain("telefone");
    expect(mensagemFalhaWhatsapp({ tipo: "cliente_alterado", mensagem: null })).toContain("recarregada");
    expect(mensagemFalhaWhatsapp({ tipo: "falha_comunicacao" })).toContain("repetir é seguro");
  });
});
