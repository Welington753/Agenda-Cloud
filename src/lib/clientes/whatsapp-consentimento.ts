// Regras de tela da autorização de mensagens automáticas pelo WhatsApp na
// ficha do cliente (docs/plans/whatsapp-oficial-etapa-2-consentimento.md,
// seções 5 e 9). O componente só desenha; quem decide é o servidor.
//
// - Nada aqui diz que uma mensagem "foi enviada" ou "vai chegar": o envio
//   automático continua desligado (`envioAutomaticoAtivo: false`).
// - Os textos T2 a T6 são propostas sem revisão jurídica (D9).
// - O nome do estabelecimento entra só depois de "com", que não depende do
//   gênero do nome ("com Barbearia Silva", nunca "do/da Barbearia Silva").
import type { TenantContextReal } from "@/lib/api/auth-api";
import type { FalhaClientesReal } from "@/lib/api/consumers-api";
import type { CanalDoAceite, ConsentimentoDoWhatsapp, EventoDoWhatsapp } from "@/lib/api/consumers-whatsapp-api";
import type { CorBadge } from "@/components/ui/badge-base";
import { temArea } from "@/lib/conta/papel";
import { mensagemFalhaBusca } from "./cadastro";

export const CANAIS: readonly CanalDoAceite[] = ["PRESENCIAL", "TELEFONE", "MENSAGEM"];

/** Rótulo do botão de escolha do canal e do campo "Canal" na ficha. */
export const ROTULO_CANAL: Record<CanalDoAceite, string> = {
  PRESENCIAL: "Pessoalmente",
  TELEFONE: "Por telefone",
  MENSAGEM: "Por mensagem",
};

/** O canal dentro de uma frase ("autorizou, por telefone, receber..."). */
const CANAL_NA_FRASE: Record<CanalDoAceite, string> = {
  PRESENCIAL: "pessoalmente",
  TELEFONE: "por telefone",
  MENSAGEM: "por mensagem",
};

const ehCanal = (v: string): v is CanalDoAceite => (CANAIS as readonly string[]).includes(v);

const RETOMADA = /^ESTABELECIMENTO_RETOMADA_([A-Z]+)$/;

/** Campo "Canal": por onde a autorização ou a retirada chegou. Origem
 * desconhecida não quebra a tela. */
export function canalDoEvento(origem: string): string {
  if (origem === "AGENDAMENTO_PUBLICO") return "Agendamento online";
  if (origem === "ESTABELECIMENTO_RETIRADA") return "Ficha do cliente";
  if (origem === "LEGADO") return "Registro anterior";
  const retomada = RETOMADA.exec(origem);
  if (retomada && ehCanal(retomada[1])) return ROTULO_CANAL[retomada[1]];
  const aceite = /^ESTABELECIMENTO_([A-Z]+)$/.exec(origem);
  if (aceite && ehCanal(aceite[1])) return ROTULO_CANAL[aceite[1]];
  return "Outra origem";
}

/** Campo "Responsável pelo registro". No agendamento online, o próprio
 * cliente marcou a opção. */
export function responsavelDoEvento(e: Pick<EventoDoWhatsapp, "origem" | "registradoPor">): string {
  if (e.registradoPor) return e.registradoPor;
  return e.origem === "AGENDAMENTO_PUBLICO" ? "Próprio cliente" : "Não informado";
}

/** O que aconteceu, no histórico. */
export function tituloDoEvento(e: Pick<EventoDoWhatsapp, "tipo" | "origem">): string {
  if (e.tipo === "OPT_OUT") return "Autorização retirada";
  return RETOMADA.test(e.origem) ? "Nova autorização" : "Autorização registrada";
}

/** Partes de data e hora do instante no fuso do estabelecimento. Fuso
 * inválido não quebra a tela: cai no fuso do aparelho. */
function partes(iso: string, timeZone?: string): Record<"day" | "month" | "year" | "hour" | "minute", string> {
  const opcoes = { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
  let formatador: Intl.DateTimeFormat;
  try {
    formatador = new Intl.DateTimeFormat("pt-BR", { ...opcoes, timeZone });
  } catch {
    formatador = new Intl.DateTimeFormat("pt-BR", opcoes);
  }
  const p = Object.fromEntries(formatador.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { day: p.day, month: p.month, year: p.year, hour: p.hour, minute: p.minute };
}

/** Data curta (dd/mm/aaaa) do instante, no fuso do estabelecimento. */
export function dataCurta(iso: string, timeZone?: string): string {
  const p = partes(iso, timeZone);
  return `${p.day}/${p.month}/${p.year}`;
}

/** Data e hora ("dd/mm/aaaa às hh:mm") no fuso do estabelecimento: histórico. */
export function dataEHora(iso: string, timeZone?: string): string {
  const p = partes(iso, timeZone);
  return `${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute}`;
}

export interface DetalhesDoRegistro {
  data: string;
  canal: string;
  responsavel: string;
}

export interface ApresentacaoDaSituacao {
  selo: string;
  cor: CorBadge;
  /** Data, canal e responsável do registro atual; `null` sem registro. */
  detalhes: DetalhesDoRegistro | null;
  /** Orientação curta, só quando há algo a fazer. */
  observacao: string | null;
}

function detalhesDo(e: EventoDoWhatsapp, timeZone?: string): DetalhesDoRegistro {
  return { data: dataCurta(e.em, timeZone), canal: canalDoEvento(e.origem), responsavel: responsavelDoEvento(e) };
}

/** T2: selo da situação e os dados do registro atual, cada um no seu campo. */
export function apresentacaoDaSituacao(c: ConsentimentoDoWhatsapp, timeZone?: string): ApresentacaoDaSituacao {
  switch (c.situacao) {
    case "AUTORIZADO":
      return { selo: "Autorizado", cor: "sucesso", detalhes: c.atual ? detalhesDo(c.atual, timeZone) : null, observacao: null };
    case "RETIRADO":
      return { selo: "Autorização retirada", cor: "aviso", detalhes: c.atual ? detalhesDo(c.atual, timeZone) : null, observacao: null };
    case "SEM_TELEFONE":
      return { selo: "Sem telefone", cor: "neutro", detalhes: null, observacao: "Inclua o telefone para registrar a autorização." };
    default:
      return { selo: "Sem autorização", cor: "neutro", detalhes: null, observacao: null };
  }
}

/** Aviso fixo enquanto o envio estiver desligado: nenhuma promessa de envio. */
export const AVISO_ENVIO_DESLIGADO = "O envio automático ainda não está disponível. As autorizações ficam registradas.";

export function avisoDoEnvio(c: Pick<ConsentimentoDoWhatsapp, "envioAutomaticoAtivo">): string | null {
  return c.envioAutomaticoAtivo ? null : AVISO_ENVIO_DESLIGADO;
}

/** Número compartilhado: a autorização é do número. */
export function avisoDoNumeroCompartilhado(n: number): string | null {
  return n > 1 ? `Vale para os ${n} cadastros com este número.` : null;
}

/** T6: depois de trocar o telefone, o número novo sem registro. */
export const AVISO_NUMERO_NOVO = "Número novo, sem autorização registrada.";

export function mostrarAvisoDeNumeroNovo(telefoneAntes: string | null, telefoneAgora: string | null, c: ConsentimentoDoWhatsapp): boolean {
  return telefoneAntes !== null && telefoneAgora !== null && telefoneAntes !== telefoneAgora && c.situacao === "SEM_REGISTRO";
}

const comoNaFrase = (canal: CanalDoAceite | null) => (canal ? CANAL_NA_FRASE[canal] : "pelo canal escolhido acima");

/** T3: declaração da autorização pelo responsável. */
export function declaracaoDoAceite(canal: CanalDoAceite | null, estabelecimento: string): string {
  return `Confirmo que o cliente autorizou, ${comoNaFrase(canal)}, receber confirmações e lembretes pelo WhatsApp sobre agendamentos com ${estabelecimento}.`;
}

/** T4: aviso e declaração da nova autorização depois de uma retirada. */
export function avisoDaRetiradaAnterior(dataDaRetirada: string): string {
  return `Autorização retirada em ${dataDaRetirada}. Registre só se o cliente pediu para voltar depois disso.`;
}

export function declaracaoDaNovaAutorizacao(canal: CanalDoAceite | null, estabelecimento: string): string {
  return `Confirmo que, depois da retirada, o cliente pediu, ${comoNaFrase(canal)}, para voltar a receber confirmações e lembretes pelo WhatsApp sobre agendamentos com ${estabelecimento}.`;
}

/** T5: pergunta e declaração da retirada. */
export const PERGUNTA_DA_RETIRADA = "Registrar que o cliente retirou a autorização para confirmações e lembretes pelo WhatsApp?";
export const DECLARACAO_DA_RETIRADA = "Confirmo que o próprio cliente pediu a retirada.";

/** Linha do histórico: o que aconteceu, o canal e quem registrou. */
export function descricaoDoEvento(e: EventoDoWhatsapp): { titulo: string; canal: string; responsavel: string } {
  return { titulo: tituloDoEvento(e), canal: canalDoEvento(e.origem), responsavel: responsavelDoEvento(e) };
}

/** Aviso depois de um registro bem-sucedido. */
export function avisoDoRegistro(modo: "aceite" | "retomada" | "retirada", gravado: boolean | undefined): string {
  if (gravado === false) return "Já estava registrado assim. Nada mudou.";
  return modo === "retirada" ? "Retirada de autorização registrada." : "Autorização registrada.";
}

/** Aceite e nova autorização: quem gerencia clientes. */
export function podeRegistrarAceite(contexto: Pick<TenantContextReal, "role" | "areas"> | null | undefined): boolean {
  return temArea(contexto, "CLIENTES_GERENCIAR");
}

/** Retirada pedida pelo cliente: também quem só consulta clientes (D6). */
export function podeRegistrarRetirada(contexto: Pick<TenantContextReal, "role" | "areas"> | null | undefined): boolean {
  return temArea(contexto, "CLIENTES_VER") || temArea(contexto, "CLIENTES_GERENCIAR");
}

/** Nome do estabelecimento nas declarações: o da unidade, ou o do estabelecimento. */
export function nomeDoEstabelecimento(contexto: Pick<TenantContextReal, "tenantName" | "unit"> | null | undefined): string {
  return contexto?.unit?.name?.trim() || contexto?.tenantName?.trim() || "estabelecimento";
}

export function mensagemFalhaWhatsapp(falha: FalhaClientesReal): string {
  switch (falha.tipo) {
    case "retirada_anterior":
      return "O cliente tinha retirado a autorização. Para voltar, confirme a nova autorização abaixo.";
    case "retirada_alterada":
      return "A autorização deste cliente mudou enquanto a tela estava aberta. Confira de novo antes de registrar.";
    case "cliente_alterado":
      return "Este cadastro foi alterado por outra pessoa. A ficha foi recarregada: confira o telefone antes de registrar.";
    case "cliente_unificado":
      return "Este cadastro foi unificado com outro. Abra o cadastro principal.";
    case "sem_telefone":
      return "Este cliente não tem telefone cadastrado. Inclua o telefone antes de registrar a autorização.";
    case "sem_permissao":
      return "Você não tem permissão para fazer este registro neste estabelecimento.";
    case "dados_invalidos":
      return falha.mensagem ?? "Escolha o canal e confirme a declaração para registrar.";
    case "falha_comunicacao":
      return "A conexão caiu antes de o servidor confirmar. Recarregue a ficha para ver se o registro foi feito; repetir é seguro.";
    default:
      return mensagemFalhaBusca(falha);
  }
}
