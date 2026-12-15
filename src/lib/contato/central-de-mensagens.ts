// Central de mensagens da Agenda — regras puras de tela (etapa 3,
// docs/plans/whatsapp-semiautomatico-etapa-3.md). Sem React e sem relógio
// implícito: `agora` é sempre parâmetro.
//
// A lista vem do servidor uma vez (abrir a Agenda, voltar à tela, Atualizar).
// Entre leituras, um único temporizador local move as mensagens entre os
// grupos quando chega o horário de envio, o prazo ou o fim de uma reserva —
// sem chamar o servidor. Quem decide o que pode ser aberto é o servidor, que
// confere tudo de novo no `abrir`.
import type {
  AlertaDaMensagem,
  CentralDeMensagens,
  FalhaDaCentral,
  MensagemDaCentral,
  MinhaAbertura,
  RecusaDaCentral,
  ReservaDaMensagem,
  TipoDaMensagem,
} from "@/lib/api/whatsapp-manual-api";
import { dataNoFuso, horaNoFuso } from "./whatsapp";

export const ROTULO_DO_TIPO: Readonly<Record<TipoDaMensagem, string>> = {
  CONFIRMATION: "Confirmação",
  REMINDER_DAY_BEFORE: "Lembrete de amanhã",
  REMINDER_2H: "Lembrete de 2 horas",
};

export type AbaDaCentral = "pendentes" | "proximas" | "enviadas" | "vencidas";

export const ABAS: readonly { id: AbaDaCentral; rotulo: string }[] = [
  { id: "pendentes", rotulo: "Pendentes" },
  { id: "proximas", rotulo: "Próximas" },
  { id: "enviadas", rotulo: "Enviadas" },
  { id: "vencidas", rotulo: "Vencidas" },
];

export const VAZIO_DA_ABA: Readonly<Record<AbaDaCentral, string>> = {
  pendentes: "Nenhuma mensagem para enviar agora.",
  proximas: "Nenhuma mensagem programada para os próximos 7 dias.",
  enviadas: "Nenhum envio declarado nos últimos 7 dias.",
  vencidas: "Nenhuma mensagem vencida nos últimos 7 dias.",
};

/** Aviso curto no topo da central. */
export const AVISO_DO_ENVIO = "O envio é manual. Confirme aqui após enviar pelo WhatsApp.";

/** O limite que a tela explica sempre, ao abrir "Por que confirmar?". */
export const EXPLICACAO_DA_DECLARACAO =
  "O WhatsApp não informa ao TimVix se a mensagem foi enviada ou recebida. “Enviada” é a declaração de quem enviou.";

export const PERGUNTA_DO_ENVIO = "Enviou a mensagem?";

/** Releitura ao voltar à tela só depois deste tempo desde a última. */
export const RELEITURA_MINIMA_MS = 60_000;

/** Quem usa a central: quem vê a agenda e o telefone do cliente nela (a mesma
 * regra do servidor). O dono vê o telefone sempre; a equipe, com Clientes. */
export function podeUsarCentral(tem: (area: "AGENDA_VER" | "CLIENTES_VER") => boolean, ehDono: boolean): boolean {
  return tem("AGENDA_VER") && (ehDono || tem("CLIENTES_VER"));
}

const ms = (iso: string) => new Date(iso).getTime();

/** Diferença entre o relógio do servidor e o do aparelho, na leitura. */
export function desvioDoRelogio(agoraDoServidor: string, recebidaEm: Date): number {
  const servidor = ms(agoraDoServidor);
  return Number.isFinite(servidor) ? servidor - recebidaEm.getTime() : 0;
}

/** Agora pelo relógio do servidor, estimado pelo do aparelho. */
export function agoraEstimado(aparelho: Date, desvioMs: number): Date {
  return new Date(aparelho.getTime() + desvioMs);
}

function semReservaVencida(m: MensagemDaCentral, agora: number): MensagemDaCentral {
  if (!m.reserva || ms(m.reserva.expiraEm) > agora) return m;
  // A reserva expirou sem resposta: some, e o alerta passa a valer.
  const alerta: AlertaDaMensagem = m.alerta ?? { tipo: "SEM_CONFIRMACAO", por: m.reserva.por, em: m.reserva.desde };
  return { ...m, reserva: null, alerta };
}

/**
 * Move as mensagens entre os grupos pelo relógio local (já corrigido pelo
 * desvio): próxima cujo horário chegou vira pendente; pendente cujo prazo
 * passou vira vencida; reserva expirada some com alerta. Nada é enviado nem
 * marcado.
 */
export function reagrupar(central: CentralDeMensagens, agora: Date): CentralDeMensagens {
  const t = agora.getTime();
  const pendentes: MensagemDaCentral[] = [];
  const proximas: MensagemDaCentral[] = [];
  const vencidas = [...central.vencidas];
  for (const m of [...central.pendentes, ...central.proximas]) {
    const atual = semReservaVencida(m, t);
    if (ms(atual.prazo) <= t) vencidas.push({ ...atual, grupo: "VENCIDAS", reserva: null });
    else if (ms(atual.programadaPara) <= t) pendentes.push({ ...atual, grupo: "PENDENTES" });
    else proximas.push({ ...atual, grupo: "PROXIMAS" });
  }
  pendentes.sort((a, b) => a.programadaPara.localeCompare(b.programadaPara));
  proximas.sort((a, b) => a.programadaPara.localeCompare(b.programadaPara));
  vencidas.sort((a, b) => b.prazo.localeCompare(a.prazo));
  return { ...central, pendentes, proximas, vencidas };
}

/** Próximo instante em que algum item muda de grupo ou de estado, ou `null`. */
export function proximoVencimento(central: CentralDeMensagens, agora: Date): Date | null {
  const t = agora.getTime();
  let menor = Infinity;
  const considerar = (iso: string | undefined) => {
    if (!iso) return;
    const v = ms(iso);
    if (v > t && v < menor) menor = v;
  };
  for (const m of central.proximas) {
    considerar(m.programadaPara);
    considerar(m.prazo);
  }
  for (const m of central.pendentes) {
    considerar(m.prazo);
    considerar(m.reserva?.expiraEm);
  }
  return Number.isFinite(menor) ? new Date(menor) : null;
}

/**
 * Aberturas minhas ainda sem resposta que NÃO aparecem como a reserva de uma
 * pendente (outra aba, reserva expirada ou já substituída). Ficam num bloco
 * próprio com "Sim, enviei" e "Ainda não": a resposta nunca se perde, mesmo se
 * a aba que abriu o WhatsApp foi descartada pelo celular.
 */
export function aberturasSemResposta(central: CentralDeMensagens): MinhaAbertura[] {
  const naLista = new Set(
    central.pendentes.map((m) => (m.reserva?.minha ? m.reserva.tentativaId : null)).filter((id): id is string => !!id),
  );
  return central.minhasAberturas.filter((a) => !naLista.has(a.tentativaId));
}

/** Número do selo: o que espera alguém agir. A pergunta de uma abertura só
 * soma quando a mensagem não está já entre as pendentes (sem contar duas vezes). */
export function contagemDoSelo(central: CentralDeMensagens): number {
  const pendentes = new Set(central.pendentes.map((m) => m.id));
  const tarefas = new Set(aberturasSemResposta(central).map((a) => a.tarefaId).filter((id) => !pendentes.has(id)));
  return pendentes.size + tarefas.size;
}

export function textoDaAbertura(a: MinhaAbertura, tz: string | null): string {
  const hora = quando(a.abertaEm, tz)?.hora ?? "";
  return `Você abriu a mensagem de ${a.cliente || "cliente"} (${ROTULO_DO_TIPO[a.tipo].toLowerCase()}) às ${hora}. ${PERGUNTA_DO_ENVIO}`;
}

/**
 * A mensagem já foi aberta por alguém (reserva vigente ou alerta de uma
 * abertura anterior): o botão passa a ser "Reabrir WhatsApp". Só o rótulo
 * muda; quem decide se pode abrir de novo continua sendo o servidor.
 */
export function jaFoiAberta(m: Pick<MensagemDaCentral, "reserva" | "alerta">): boolean {
  return !!m.reserva || !!m.alerta;
}

/**
 * Tempo que falta para a reserva terminar, em "m:ss", pelo relógio local já
 * corrigido pelo desvio do servidor. `null` quando já terminou: a reserva
 * some com a próxima reorganização local, sem chamar o servidor.
 */
export function tempoRestante(expiraEm: string, agora: Date): string | null {
  const segundos = Math.ceil((ms(expiraEm) - agora.getTime()) / 1000);
  if (!Number.isFinite(segundos) || segundos <= 0) return null;
  return `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")}`;
}

export function textoDoTempoRestante(expiraEm: string, agora: Date): string | null {
  const t = tempoRestante(expiraEm, agora);
  return t ? `Reserva termina em ${t}` : null;
}

/** Atraso do temporizador local até o próximo vencimento (mínimo 1 s; teto de 24 h). */
export function atrasoDoTemporizador(vencimento: Date | null, agora: Date): number | null {
  if (!vencimento) return null;
  return Math.min(Math.max(vencimento.getTime() - agora.getTime() + 500, 1000), 24 * 60 * 60_000);
}

function quando(iso: string, tz: string | null): { data: string; hora: string } | null {
  if (!tz) return null;
  const data = dataNoFuso(iso, tz);
  const hora = horaNoFuso(iso, tz);
  return data && hora ? { data: data.slice(0, 5), hora } : null;
}

/** "15/12 às 10:00" no fuso do estabelecimento. */
export function diaEHora(iso: string, tz: string | null): string {
  const q = quando(iso, tz);
  return q ? `${q.data} às ${q.hora}` : "";
}

/** Linha do atendimento: "Atendimento em 15/12 às 10:00". */
export function textoDoAtendimento(m: Pick<MensagemDaCentral, "inicio">, tz: string | null): string {
  const d = diaEHora(m.inicio, tz);
  return d ? `Atendimento em ${d}` : "";
}

export function textoDaProxima(m: Pick<MensagemDaCentral, "programadaPara">, tz: string | null): string {
  const q = quando(m.programadaPara, tz);
  return q ? `A partir de ${q.hora} de ${q.data}` : "";
}

export function textoDaReserva(r: ReservaDaMensagem, tz: string | null): string {
  const hora = quando(r.desde, tz)?.hora ?? "";
  return r.minha ? `Você abriu às ${hora}. ${PERGUNTA_DO_ENVIO}` : `${r.por} está enviando esta mensagem desde ${hora}.`;
}

export function textoDoAlerta(a: AlertaDaMensagem, tz: string | null): string {
  const hora = quando(a.em, tz)?.hora ?? "";
  switch (a.tipo) {
    case "SEM_CONFIRMACAO":
      return `Esta mensagem foi aberta anteriormente, mas o envio não foi confirmado. Verifique antes de enviar novamente. (Aberta por ${a.por} às ${hora}.)`;
    case "DECLARADA_FORA_DA_RESERVA":
      return `${a.por} declarou ter enviado às ${hora} por uma abertura anterior. Confira antes de enviar.`;
    case "NUMERO_ANTERIOR":
      return `${a.por} declarou o envio às ${hora} para o número anterior do cliente. Confira antes de enviar ao número atual.`;
  }
}

export function textoDaDeclaracao(d: { por: string; em: string }, tz: string | null): string {
  const q = diaEHora(d.em, tz);
  return `Envio declarado por ${d.por} em ${q}. O WhatsApp não confirma o recebimento.`;
}

export function textoDaVencida(m: Pick<MensagemDaCentral, "prazo" | "alerta">, tz: string | null): string {
  const base = `Prazo encerrado em ${diaEHora(m.prazo, tz)}.`;
  return m.alerta ? `${base} Aberta, sem confirmação de envio.` : base;
}

/** Texto de uma recusa do servidor, para mostrar no item. */
export function mensagemDaRecusa(r: RecusaDaCentral, tz: string | null): string {
  switch (r.code) {
    case "EM_ENVIO_POR_OUTRA_PESSOA":
      return `${r.por ?? "Outra pessoa"} está enviando esta mensagem${r.desde ? ` desde ${quando(r.desde, tz)?.hora ?? ""}` : ""}. Aguarde a resposta.`;
    case "EM_ENVIO_POR_VOCE":
      return `Você já abriu esta mensagem${r.desde ? ` às ${quando(r.desde, tz)?.hora ?? ""}` : ""}, em outra aba ou antes. Enviou?`;
    case "ABERTA_ANTES_SEM_CONFIRMACAO":
      return "Esta mensagem foi aberta anteriormente, mas o envio não foi confirmado. Verifique antes de enviar novamente.";
    case "TELEFONE_ALTERADO":
      return r.registrada
        ? "Registramos o envio para o número anterior. O cliente tem um número novo; confira antes de enviar de novo."
        : "O telefone do cliente mudou depois que você abriu esta mensagem. Responda se enviou ao número anterior antes de abrir para o número novo.";
    case "ABERTURA_ENCERRADA":
      return "Esta abertura já terminou (passaram 5 minutos, foi respondida ou substituída). Confira a lista antes de abrir de novo.";
    case "OUTRA_DECLARACAO_DE_ENVIO":
      return "Alguém declarou ter enviado esta mensagem depois que você a abriu. Confira antes de enviar.";
    case "AUTORIZACAO_RETIRADA":
      return r.registrada
        ? "Registramos sua declaração, mas o cliente retirou a autorização depois que a mensagem foi aberta. Não envie de novo."
        : "O cliente retirou a autorização para confirmações e lembretes pelo WhatsApp.";
    case "SEM_AUTORIZACAO":
      return "Este número não tem autorização registrada para confirmações e lembretes pelo WhatsApp.";
    case "SEM_TELEFONE":
      return "O cliente não tem um telefone válido cadastrado.";
    case "FORA_DO_PRAZO":
      return r.registrada ? "Registramos sua declaração, mas o prazo desta mensagem já tinha passado." : "O prazo desta mensagem já passou.";
    case "AINDA_NAO_E_HORA":
      return "Esta mensagem ainda não está no horário de envio.";
    case "JA_ENVIADA":
      return "Esta mensagem já foi declarada como enviada.";
    case "TAREFA_INVALIDADA":
      return r.registrada
        ? "Registramos sua declaração, mas o agendamento mudou depois que a mensagem foi aberta."
        : "Esta mensagem não vale mais: o agendamento mudou ou foi cancelado.";
  }
}

/** Texto de uma falha que não é recusa. */
export function mensagemDaFalha(f: Exclude<FalhaDaCentral, { tipo: "recusa" }>): string {
  switch (f.tipo) {
    case "nao_autenticado":
      return "Sua sessão terminou. Entre de novo para continuar.";
    case "sem_permissao":
      return "Você não tem acesso às mensagens da agenda deste estabelecimento.";
    case "sem_acesso":
      return "Mensagem não encontrada. Atualize a lista.";
    case "falha_comunicacao":
      return "Não foi possível falar com o servidor. Confira a conexão e tente de novo.";
    case "conflito":
    case "dados_invalidos":
      return f.mensagem ?? "Não foi possível concluir. Atualize a lista e tente de novo.";
    case "indisponivel":
      return "As mensagens não estão disponíveis agora. Tente de novo em instantes.";
  }
}

/** Mensagem nova do resultado de "Sim, enviei". */
export function avisoDaDeclaracao(situacao: "ENVIADA" | "FORA_DA_RESERVA" | "JA_RESPONDIDA"): string {
  switch (situacao) {
    case "ENVIADA":
      return "Envio registrado como declarado por você.";
    case "FORA_DA_RESERVA":
      return "Registramos sua declaração, mas esta mensagem já estava com outra abertura. Quem estiver com ela verá o aviso.";
    case "JA_RESPONDIDA":
      return "Esta resposta já estava registrada.";
  }
}
