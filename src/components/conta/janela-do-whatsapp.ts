// Janela do WhatsApp da central de mensagens (central-de-mensagens.tsx).
import type { AberturaDaMensagem } from "@/lib/api/whatsapp-manual-api";
import { linkWhatsapp, mensagemManual } from "@/lib/contato/whatsapp";

/** A janela nasce no clique (senão o navegador bloqueia) e só recebe o
 * endereço depois que o servidor conferiu tudo. */
export function novaJanela(): Window | null {
  const janela = window.open("", "_blank");
  if (janela) janela.opener = null;
  return janela;
}

/**
 * Leva ao wa.me com os dados que o servidor ACABOU de conferir. Nenhum link
 * fica guardado na tela: "Reabrir WhatsApp" pede ao servidor de novo. Se o
 * navegador bloqueou a nova janela, segue nesta mesma aba.
 */
export function irParaWhatsapp(janela: Window | null, a: AberturaDaMensagem): boolean {
  const href = linkWhatsapp(
    a.telefone,
    mensagemManual(a.tipo, {
      nomeCliente: a.cliente,
      estabelecimento: a.estabelecimento,
      inicio: a.inicio,
      timezone: a.fusoHorario,
      conferidoEm: a.conferidoEm,
    }) ?? undefined,
  );
  if (!href) {
    janela?.close();
    return false;
  }
  if (janela) janela.location.href = href;
  else window.location.assign(href);
  return true;
}
