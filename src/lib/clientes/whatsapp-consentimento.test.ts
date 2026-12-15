import { describe, expect, it } from "vitest";
import type { ConsentimentoDoWhatsapp, EventoDoWhatsapp } from "@/lib/api/consumers-whatsapp-api";
import {
  AVISO_ENVIO_DESLIGADO,
  AVISO_NUMERO_NOVO,
  DECLARACAO_DA_RETIRADA,
  PERGUNTA_DA_RETIRADA,
  apresentacaoDaSituacao,
  avisoDaRetiradaAnterior,
  avisoDoEnvio,
  avisoDoNumeroCompartilhado,
  avisoDoRegistro,
  canalDoEvento,
  dataCurta,
  dataEHora,
  declaracaoDaNovaAutorizacao,
  declaracaoDoAceite,
  descricaoDoEvento,
  mensagemFalhaWhatsapp,
  mostrarAvisoDeNumeroNovo,
  nomeDoEstabelecimento,
  podeRegistrarAceite,
  podeRegistrarRetirada,
  responsavelDoEvento,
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
    fusoHorario: FUSO,
    ...c,
  };
}

// Frases que não podem aparecer enquanto o envio estiver desligado.
const PROMESSA = /foi enviad|será enviad|vai receber|vai chegar|chegará|receberá/i;
// Construções que dependem do gênero do nome do estabelecimento.
const GENERO = /\b(no|na|do|da|pelo|pela) Barbearia/;
// Termo antigo, substituído por "retirada de autorização".
const ANTIGO = /pediu para parar|pedido para parar/i;

describe("canalDoEvento", () => {
  it("traduz cada origem conhecida", () => {
    expect(canalDoEvento("AGENDAMENTO_PUBLICO")).toBe("Agendamento online");
    expect(canalDoEvento("ESTABELECIMENTO_PRESENCIAL")).toBe("Pessoalmente");
    expect(canalDoEvento("ESTABELECIMENTO_TELEFONE")).toBe("Por telefone");
    expect(canalDoEvento("ESTABELECIMENTO_MENSAGEM")).toBe("Por mensagem");
    expect(canalDoEvento("ESTABELECIMENTO_RETOMADA_TELEFONE")).toBe("Por telefone");
    expect(canalDoEvento("ESTABELECIMENTO_RETIRADA")).toBe("Ficha do cliente");
    expect(canalDoEvento("LEGADO")).toBe("Registro anterior");
  });

  it("origem desconhecida não quebra a tela", () => {
    expect(canalDoEvento("WEBHOOK_SAIR")).toBe("Outra origem");
    expect(canalDoEvento("ESTABELECIMENTO_FAX")).toBe("Outra origem");
    expect(canalDoEvento("ESTABELECIMENTO_RETOMADA_FAX")).toBe("Outra origem");
  });
});

describe("data e hora no fuso do estabelecimento", () => {
  it("histórico: data e hora no fuso, não no do aparelho", () => {
    // 02:30 UTC de 11/12 ainda é 10/12 em São Paulo (UTC-3) e já é 11/12 em Lisboa.
    expect(dataEHora("2026-12-11T02:30:00.000Z", "America/Sao_Paulo")).toBe("10/12/2026 às 23:30");
    expect(dataEHora("2026-12-11T02:30:00.000Z", "Europe/Lisbon")).toBe("11/12/2026 às 02:30");
    expect(dataEHora("2026-12-10T15:05:00.000Z", "America/Manaus")).toBe("10/12/2026 às 11:05");
    expect(dataCurta("2026-12-11T02:30:00.000Z", "America/Sao_Paulo")).toBe("10/12/2026");
  });

  it("meia-noite sai como 00, nunca 24", () => {
    expect(dataEHora("2026-12-11T03:00:00.000Z", "America/Sao_Paulo")).toBe("11/12/2026 às 00:00");
  });

  it("fuso inválido não quebra a tela", () => {
    expect(dataEHora("2026-12-11T02:30:00.000Z", "Fuso/Inexistente")).toMatch(/^\d{2}\/\d{2}\/2026 às \d{2}:\d{2}$/);
  });
});

describe("responsavelDoEvento", () => {
  it("quem registrou; no agendamento online, o próprio cliente", () => {
    expect(responsavelDoEvento({ origem: "ESTABELECIMENTO_TELEFONE", registradoPor: "Recepção" })).toBe("Recepção");
    expect(responsavelDoEvento({ origem: "AGENDAMENTO_PUBLICO", registradoPor: null })).toBe("Próprio cliente");
    expect(responsavelDoEvento({ origem: "LEGADO", registradoPor: null })).toBe("Não informado");
  });
});

describe("apresentacaoDaSituacao (T2)", () => {
  it("autorizado: selo de sucesso; data no fuso, canal e responsável em campos separados", () => {
    const a = apresentacaoDaSituacao(
      consentimento({ situacao: "AUTORIZADO", atual: evento({ origem: "ESTABELECIMENTO_TELEFONE", registradoPor: "Recepção" }) }),
      FUSO,
    );
    expect(a).toEqual({
      selo: "Autorizado",
      cor: "sucesso",
      detalhes: { data: "10/12/2026", canal: "Por telefone", responsavel: "Recepção" },
      observacao: null,
    });
  });

  it("retirado: selo \"Autorização retirada\" com os dados da retirada", () => {
    const a = apresentacaoDaSituacao(
      consentimento({ situacao: "RETIRADO", atual: evento({ tipo: "OPT_OUT", origem: "ESTABELECIMENTO_RETIRADA", registradoPor: "Ana" }) }),
      FUSO,
    );
    expect(a.selo).toBe("Autorização retirada");
    expect(a.cor).toBe("aviso");
    expect(a.detalhes).toEqual({ data: "10/12/2026", canal: "Ficha do cliente", responsavel: "Ana" });
  });

  it("sem registro e sem telefone: neutros, sem campos de registro", () => {
    expect(apresentacaoDaSituacao(consentimento())).toEqual({ selo: "Sem autorização", cor: "neutro", detalhes: null, observacao: null });
    const semTelefone = apresentacaoDaSituacao(consentimento({ situacao: "SEM_TELEFONE" }));
    expect(semTelefone.selo).toBe("Sem telefone");
    expect(semTelefone.observacao).toBe("Inclua o telefone para registrar a autorização.");
  });

  it("nenhuma situação promete envio nem usa o termo antigo", () => {
    for (const situacao of ["AUTORIZADO", "RETIRADO", "SEM_REGISTRO", "SEM_TELEFONE"] as const) {
      const c = consentimento({ situacao, atual: situacao === "RETIRADO" ? evento({ tipo: "OPT_OUT" }) : evento() });
      const textos = JSON.stringify(apresentacaoDaSituacao(c, FUSO));
      expect(textos).not.toMatch(PROMESSA);
      expect(textos).not.toMatch(ANTIGO);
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

  it("número novo: frase curta", () => {
    expect(AVISO_NUMERO_NOVO).toBe("Número novo, sem autorização registrada.");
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
  it("aceite cita o canal escolhido e o estabelecimento depois de \"com\"", () => {
    expect(declaracaoDoAceite("PRESENCIAL", "Barbearia Silva")).toBe(
      "Confirmo que o cliente autorizou, pessoalmente, receber confirmações e lembretes pelo WhatsApp sobre agendamentos com Barbearia Silva.",
    );
    expect(declaracaoDoAceite(null, "Barbearia Silva")).toContain("pelo canal escolhido acima");
  });

  it("nova autorização: aviso com a data da retirada e declaração com o canal", () => {
    expect(avisoDaRetiradaAnterior("01/12/2026")).toBe(
      "Autorização retirada em 01/12/2026. Registre só se o cliente pediu para voltar depois disso.",
    );
    expect(declaracaoDaNovaAutorizacao("MENSAGEM", "Barbearia Silva")).toBe(
      "Confirmo que, depois da retirada, o cliente pediu, por mensagem, para voltar a receber confirmações e lembretes pelo WhatsApp sobre agendamentos com Barbearia Silva.",
    );
  });

  it("retirada pergunta antes de registrar", () => {
    expect(PERGUNTA_DA_RETIRADA).toBe("Registrar que o cliente retirou a autorização para confirmações e lembretes pelo WhatsApp?");
    expect(DECLARACAO_DA_RETIRADA).toBe("Confirmo que o próprio cliente pediu a retirada.");
  });

  it("nenhuma declaração depende do gênero do nome nem usa o termo antigo", () => {
    const textos = [
      declaracaoDoAceite("TELEFONE", "Barbearia Silva"),
      declaracaoDaNovaAutorizacao("TELEFONE", "Barbearia Silva"),
      avisoDaRetiradaAnterior("01/12/2026"),
      PERGUNTA_DA_RETIRADA,
      DECLARACAO_DA_RETIRADA,
    ];
    for (const t of textos) {
      expect(t).not.toMatch(GENERO);
      expect(t).not.toMatch(ANTIGO);
      expect(t).not.toMatch(PROMESSA);
    }
  });
});

describe("descricaoDoEvento", () => {
  it("título pelo tipo e pela origem; canal e responsável separados", () => {
    expect(descricaoDoEvento(evento({ tipo: "OPT_OUT", origem: "ESTABELECIMENTO_RETIRADA", registradoPor: "Ana" }))).toEqual({
      titulo: "Autorização retirada",
      canal: "Ficha do cliente",
      responsavel: "Ana",
    });
    expect(descricaoDoEvento(evento())).toEqual({ titulo: "Autorização registrada", canal: "Agendamento online", responsavel: "Próprio cliente" });
    expect(descricaoDoEvento(evento({ origem: "ESTABELECIMENTO_RETOMADA_MENSAGEM", registradoPor: "Ana" })).titulo).toBe("Nova autorização");
  });
});

describe("avisoDoRegistro", () => {
  it("retirada, autorização e repetição sem mudança", () => {
    expect(avisoDoRegistro("retirada", true)).toBe("Retirada de autorização registrada.");
    expect(avisoDoRegistro("aceite", true)).toBe("Autorização registrada.");
    expect(avisoDoRegistro("retomada", undefined)).toBe("Autorização registrada.");
    expect(avisoDoRegistro("retirada", false)).toBe("Já estava registrado assim. Nada mudou.");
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
    expect(mensagemFalhaWhatsapp({ tipo: "retirada_anterior", mensagem: null, retirada: null })).not.toMatch(ANTIGO);
    expect(mensagemFalhaWhatsapp({ tipo: "retirada_alterada", mensagem: null, retirada: null })).toContain("mudou");
    expect(mensagemFalhaWhatsapp({ tipo: "sem_telefone", mensagem: null })).toContain("telefone");
    expect(mensagemFalhaWhatsapp({ tipo: "cliente_alterado", mensagem: null })).toContain("recarregada");
    expect(mensagemFalhaWhatsapp({ tipo: "falha_comunicacao" })).toContain("repetir é seguro");
  });
});
