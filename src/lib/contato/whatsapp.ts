// Contato pelo WhatsApp a partir da área real — regras puras, sem React.
//
// O QUE ISTO É: um link oficial `https://wa.me/<telefone>?text=<mensagem>`
// que abre o WhatsApp do RESPONSÁVEL com a conversa e o texto prontos. Quem
// revisa e envia é a pessoa, no WhatsApp dela.
//
// O QUE ISTO NÃO É: notificação automática. Gerar ou abrir o link não grava
// nada, não marca mensagem como enviada e não confirma, cancela, remarca nem
// muda status de reserva nenhuma. A remarcação continua pelo fluxo da agenda,
// depois do acordo com o cliente.
//
// Telefone: a mesma regra de `normalizePhone` do backend
// (backend/src/auth/phone-normalizer.ts) — 10 a 13 dígitos, Brasil (+55)
// quando o código do país não vem explícito. Fora disso, não há link: um
// número inventado abriria a conversa com outra pessoa.

const TELEFONE_MIN_DIGITOS = 10;
const TELEFONE_MAX_DIGITOS = 13;

/** Telefone no formato internacional que o wa.me espera (só dígitos, com o
 * código do país), ou `null` quando não é um telefone válido. */
export function telefoneParaWhatsapp(telefone: string | null | undefined): string | null {
  if (!telefone) return null;
  const digitos = telefone.replace(/\D/g, "");
  if (digitos.length < TELEFONE_MIN_DIGITOS || digitos.length > TELEFONE_MAX_DIGITOS) return null;

  const jaTemCodigoDoPais =
    telefone.trim().startsWith("+55") || (digitos.startsWith("55") && digitos.length > 11);
  return jaTemCodigoDoPais ? digitos : `55${digitos}`;
}

/** Link oficial do WhatsApp; `texto` vai codificado. `null` sem telefone válido. */
export function linkWhatsapp(telefone: string | null | undefined, texto?: string): string | null {
  const numero = telefoneParaWhatsapp(telefone);
  if (!numero) return null;
  const base = `https://wa.me/${numero}`;
  return texto ? `${base}?text=${encodeURIComponent(texto)}` : base;
}

/**
 * Data de calendário (`dd/mm/aaaa`) de um instante, no fuso do
 * ESTABELECIMENTO — nunca no do navegador. Fuso inválido devolve `null`.
 */
export function dataNoFuso(instante: string, timezone: string): string | null {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: timezone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(new Date(instante));
  } catch {
    return null;
  }
}

export interface DadosCombinarHorario {
  nomeCliente: string;
  estabelecimento: string;
  /** Instante de início da reserva (ISO). */
  startAt: string;
  /** Hora local de início devolvida pelo backend (`localStart`, `HH:MM`). */
  horaLocal: string;
  /** Fuso do estabelecimento devolvido com a reserva. */
  timezone: string;
}

/**
 * Mensagem neutra para combinar outro horário. Leva só o primeiro nome, o
 * estabelecimento, a data e a hora — de propósito, nenhum dado do serviço
 * (pode ser sensível: consulta, procedimento, terapia...).
 *
 * É um PEDIDO de conversa: o texto nunca diz que a reserva já mudou, e deixa
 * claro que a disponibilidade é conferida antes de confirmar a alteração.
 */
export function mensagemCombinarOutroHorario(dados: DadosCombinarHorario): string | null {
  const data = dataNoFuso(dados.startAt, dados.timezone);
  if (!data || !/^\d{2}:\d{2}$/.test(dados.horaLocal)) return null;
  const primeiroNome = dados.nomeCliente.trim().split(/\s+/)[0] ?? "";
  const estabelecimento = dados.estabelecimento.trim().replace(/\s+/g, " ");
  return [
    primeiroNome ? `Olá, ${primeiroNome}!` : "Olá!",
    ...(estabelecimento ? [`Aqui é a equipe de ${estabelecimento}.`] : []),
    `Precisamos combinar outro horário para seu agendamento de ${data} às ${dados.horaLocal}.`,
    "Qual dia ou período fica melhor para você?",
    "Vamos conferir a disponibilidade antes de confirmar a alteração.",
  ].join(" ");
}

/** Hora local (`HH:MM`, 24 h) de um instante no fuso do ESTABELECIMENTO. Fuso inválido devolve `null`. */
export function horaNoFuso(instante: string, timezone: string): string | null {
  try {
    const partes = new Intl.DateTimeFormat("pt-BR", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(instante));
    const hora = partes.find((p) => p.type === "hour")?.value;
    const minuto = partes.find((p) => p.type === "minute")?.value;
    return hora && minuto ? `${hora}:${minuto}` : null;
  } catch {
    return null;
  }
}

/** As três mensagens da fila (etapa 3, envio manual pelo WhatsApp do funcionário). */
export type TipoDaMensagemManual = "CONFIRMATION" | "REMINDER_DAY_BEFORE" | "REMINDER_2H";

export interface DadosDaMensagemManual {
  nomeCliente: string;
  estabelecimento: string;
  /** Início do atendimento que o texto cita (ISO). */
  inicio: string;
  /** Fuso do estabelecimento. */
  timezone: string;
  /** Relógio do SERVIDOR quando conferiu a abertura (ISO): decide "hoje" e "amanhã". */
  conferidoEm: string;
}

/** Dias de calendário de `de` até `ate`, os dois no fuso do estabelecimento. */
function diasDeCalendario(de: string, ate: string, timezone: string): number | null {
  const utc = (instante: string) => {
    const data = dataNoFuso(instante, timezone);
    if (!data) return null;
    const [dia, mes, ano] = data.split("/").map(Number);
    return Date.UTC(ano, mes - 1, dia);
  };
  const a = utc(de);
  const b = utc(ate);
  return a === null || b === null ? null : Math.round((b - a) / 86_400_000);
}

/**
 * Texto da confirmação e dos lembretes enviados à mão pelo `wa.me`. Só o
 * primeiro nome, o estabelecimento, a data e a hora — nunca serviço, preço
 * ou profissional. Antes do nome do estabelecimento, só "com" (não depende
 * do gênero do nome).
 *
 * "Hoje" e "amanhã" comparam a data do atendimento com a data em que o
 * servidor conferiu a abertura, as duas no fuso do estabelecimento: o
 * lembrete de 2 horas de um atendimento às 00:30 sai às 22:30 da véspera e
 * diz "amanhã", com a data. Fora de hoje e amanhã, só a data.
 */
export function mensagemManual(tipo: TipoDaMensagemManual, dados: DadosDaMensagemManual): string | null {
  const data = dataNoFuso(dados.inicio, dados.timezone);
  const hora = horaNoFuso(dados.inicio, dados.timezone);
  if (!data || !hora) return null;
  const primeiroNome = dados.nomeCliente.trim().split(/\s+/)[0] ?? "";
  const ola = primeiroNome ? `Olá, ${primeiroNome}!` : "Olá!";
  const estabelecimento = dados.estabelecimento.trim().replace(/\s+/g, " ");
  const com = estabelecimento ? ` com ${estabelecimento}` : "";
  if (tipo === "CONFIRMATION") {
    return `${ola} Seu agendamento${com} está confirmado para ${data} às ${hora}. Se precisar mudar, é só responder esta mensagem.`;
  }
  const dias = diasDeCalendario(dados.conferidoEm, dados.inicio, dados.timezone);
  if (dias === null) return null;
  const quando =
    dias === 0 ? `hoje, às ${hora}` : dias === 1 ? `amanhã, ${data}, às ${hora}` : `no dia ${data}, às ${hora}`;
  return `${ola} Lembrete: seu agendamento${com} é ${quando}.`;
}
