// Regras de tela da preferência de mensagens automáticas pelo WhatsApp na
// ficha do cliente (docs/plans/whatsapp-oficial-etapa-2-consentimento.md,
// seções 5 e 9). O componente só desenha; quem decide é o servidor.
//
// - Nada aqui diz que uma mensagem "foi enviada" ou "vai chegar": o envio
//   automático continua desligado (`envioAutomaticoAtivo: false`).
// - Os textos T2 a T6 são propostas sem revisão jurídica (D9).
import type { TenantContextReal } from "@/lib/api/auth-api";
import type { FalhaClientesReal } from "@/lib/api/consumers-api";
import type { CanalDoAceite, ConsentimentoDoWhatsapp, EventoDoWhatsapp } from "@/lib/api/consumers-whatsapp-api";
import type { CorBadge } from "@/components/ui/badge-base";
import { temArea } from "@/lib/conta/papel";
import { mensagemFalhaBusca } from "./cadastro";

export const CANAIS: readonly CanalDoAceite[] = ["PRESENCIAL", "TELEFONE", "MENSAGEM"];

/** Rótulo do botão de escolha do canal. */
export const ROTULO_CANAL: Record<CanalDoAceite, string> = {
  PRESENCIAL: "Pessoalmente",
  TELEFONE: "Por telefone",
  MENSAGEM: "Por mensagem",
};

/** O canal dentro de uma frase ("aceitou, por telefone, receber..."). */
const CANAL_NA_FRASE: Record<CanalDoAceite, string> = {
  PRESENCIAL: "pessoalmente",
  TELEFONE: "por telefone",
  MENSAGEM: "por mensagem",
};

const ehCanal = (v: string): v is CanalDoAceite => (CANAIS as readonly string[]).includes(v);

/** Rótulo curto da origem gravada no evento. Origem desconhecida não quebra a tela. */
export function rotuloDaOrigem(origem: string): string {
  if (origem === "AGENDAMENTO_PUBLICO") return "agendamento online";
  if (origem === "ESTABELECIMENTO_RETIRADA") return "pedido registrado pelo estabelecimento";
  if (origem === "LEGADO") return "registro anterior";
  const retomada = /^ESTABELECIMENTO_RETOMADA_([A-Z]+)$/.exec(origem);
  if (retomada && ehCanal(retomada[1])) return `nova autorização, ${CANAL_NA_FRASE[retomada[1]]}`;
  const aceite = /^ESTABELECIMENTO_([A-Z]+)$/.exec(origem);
  if (aceite && ehCanal(aceite[1])) return CANAL_NA_FRASE[aceite[1]];
  return "outra origem";
}

/** Data curta (dd/mm/aaaa) do instante, no fuso indicado (o do aparelho, sem fuso). */
export function dataCurta(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" });
}

export interface ApresentacaoDaSituacao {
  selo: string;
  cor: CorBadge;
  frase: string;
}

/** T2: selo e frase da situação atual. */
export function apresentacaoDaSituacao(c: ConsentimentoDoWhatsapp, timeZone?: string): ApresentacaoDaSituacao {
  const quem = (e: EventoDoWhatsapp) => (e.registradoPor ? `, registrado por ${e.registradoPor}` : "");
  switch (c.situacao) {
    case "AUTORIZADO": {
      const e = c.atual!;
      return {
        selo: "Autorizado",
        cor: "sucesso",
        frase: `Autorizou receber confirmação e lembretes pelo WhatsApp em ${dataCurta(e.em, timeZone)} (${rotuloDaOrigem(e.origem)}${quem(e)}).`,
      };
    }
    case "RETIRADO": {
      const e = c.atual!;
      return {
        selo: "Pediu para parar",
        cor: "aviso",
        frase: `Pediu para parar em ${dataCurta(e.em, timeZone)} (${rotuloDaOrigem(e.origem)}${quem(e)}). Mensagens automáticas não são enviadas a este número.`,
      };
    }
    case "SEM_TELEFONE":
      return {
        selo: "Sem telefone",
        cor: "neutro",
        frase: "Este cadastro não tem telefone. Inclua o telefone para registrar a preferência de mensagens.",
      };
    default:
      return {
        selo: "Sem autorização",
        cor: "neutro",
        frase: "Sem autorização registrada. Mensagens automáticas não são enviadas a este número.",
      };
  }
}

/** Aviso fixo enquanto o envio estiver desligado: nenhuma promessa de envio. */
export const AVISO_ENVIO_DESLIGADO =
  "O envio automático pelo WhatsApp ainda não está ativo. As autorizações ficam registradas para quando for ativado.";

export function avisoDoEnvio(c: Pick<ConsentimentoDoWhatsapp, "envioAutomaticoAtivo">): string | null {
  return c.envioAutomaticoAtivo ? null : AVISO_ENVIO_DESLIGADO;
}

/** Número compartilhado: a preferência é do número. */
export function avisoDoNumeroCompartilhado(n: number): string | null {
  return n > 1 ? `Vale para os ${n} cadastros com este número.` : null;
}

/** T6: depois de trocar o telefone, o número novo sem registro. */
export const AVISO_NUMERO_NOVO = "Número novo sem autorização. Registre o aceite se o cliente concordar.";

export function mostrarAvisoDeNumeroNovo(telefoneAntes: string | null, telefoneAgora: string | null, c: ConsentimentoDoWhatsapp): boolean {
  return telefoneAntes !== null && telefoneAgora !== null && telefoneAntes !== telefoneAgora && c.situacao === "SEM_REGISTRO";
}

/** T3: declaração do aceite pelo responsável. */
export function declaracaoDoAceite(canal: CanalDoAceite | null, estabelecimento: string): string {
  const como = canal ? CANAL_NA_FRASE[canal] : "pelo canal escolhido acima";
  return `Confirmo que o cliente aceitou, ${como}, receber pelo WhatsApp a confirmação e os lembretes de agendamentos do ${estabelecimento}.`;
}

/** T4: declaração da nova autorização depois de uma retirada. */
export function declaracaoDaNovaAutorizacao(dataDaRetirada: string, canal: CanalDoAceite | null, estabelecimento: string): string {
  const como = canal ? CANAL_NA_FRASE[canal] : "pelo canal escolhido acima";
  return `O cliente pediu para parar em ${dataDaRetirada}. Confirmo que, depois disso, ele pediu ${como} para voltar a receber a confirmação e os lembretes do ${estabelecimento}.`;
}

/** T5: confirmação da retirada. */
export function perguntaDaRetirada(estabelecimento: string): string {
  return `Registrar que o cliente pediu para não receber mais mensagens automáticas do ${estabelecimento}?`;
}

/** Linha do histórico: o que aconteceu, a origem e quem registrou. */
export function descricaoDoEvento(e: EventoDoWhatsapp): { titulo: string; detalhe: string } {
  const titulo = e.tipo === "OPT_IN" ? "Autorizou" : "Pediu para parar";
  const detalhe = [rotuloDaOrigem(e.origem), e.registradoPor ? `registrado por ${e.registradoPor}` : null].filter(Boolean).join(" · ");
  return { titulo, detalhe };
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
      return "O cliente tinha pedido para parar. Para voltar, confirme a nova autorização abaixo.";
    case "retirada_alterada":
      return "A situação das mensagens deste cliente mudou enquanto a tela estava aberta. Confira de novo antes de registrar.";
    case "cliente_alterado":
      return "Este cadastro foi alterado por outra pessoa. A ficha foi recarregada: confira o telefone antes de registrar.";
    case "cliente_unificado":
      return "Este cadastro foi unificado com outro. Abra o cadastro principal.";
    case "sem_telefone":
      return "Este cliente não tem telefone cadastrado. Inclua o telefone antes de registrar a preferência.";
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
