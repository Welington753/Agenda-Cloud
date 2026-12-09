// Autorização pontual na tela de quem executa (docs/plans/permissoes-individuais.md,
// etapa 4). Quando a ação está em "somente com autorização", a tela mostra o
// que será feito (ação, valor, registro e quem executa), quem pode autorizar
// e pede a senha DESSA pessoa. A senha vai só no corpo da própria operação:
// não fica guardada, não abre sessão para quem autoriza e não vale para outra
// operação. O servidor confere tudo de novo.
import type { ResultadoAcao } from "@/lib/administracao/api-contas";
import { mensagemDoResultado } from "@/lib/administracao/api-contas";
import { MENSAGEM_CAIXA_NAO_ABERTO, MENSAGEM_CAIXA_OBRIGATORIO_NO_PDV } from "@/lib/vendas/apresentacao";
import type { AreaDoEstabelecimento } from "./papel";

/** Ações com três níveis (espelha `APPROVABLE_ACTIONS` do servidor). */
export type AcaoAutorizavel =
  | "VENDAS_ALTERAR_PRECO"
  | "VENDAS_CANCELAR"
  | "VENDAS_ESTORNAR_RECEBIMENTO"
  | "RECEBIMENTOS_ESTORNAR"
  | "CAIXA_SANGRIA";

/** Área da sessão quando a ação está em "somente com autorização". */
export const AREA_COM_AUTORIZACAO: Record<AcaoAutorizavel, AreaDoEstabelecimento> = {
  VENDAS_ALTERAR_PRECO: "VENDAS_ALTERAR_PRECO_COM_AUTORIZACAO",
  VENDAS_CANCELAR: "VENDAS_CANCELAR_COM_AUTORIZACAO",
  VENDAS_ESTORNAR_RECEBIMENTO: "VENDAS_ESTORNAR_RECEBIMENTO_COM_AUTORIZACAO",
  RECEBIMENTOS_ESTORNAR: "RECEBIMENTOS_ESTORNAR_COM_AUTORIZACAO",
  CAIXA_SANGRIA: "CAIXA_SANGRIA_COM_AUTORIZACAO",
};

export const ROTULO_DA_ACAO: Record<AcaoAutorizavel, string> = {
  VENDAS_ALTERAR_PRECO: "Vender com preço diferente do sugerido",
  VENDAS_CANCELAR: "Cancelar venda",
  VENDAS_ESTORNAR_RECEBIMENTO: "Estornar recebimento de venda",
  RECEBIMENTOS_ESTORNAR: "Estornar recebimento de atendimento",
  CAIXA_SANGRIA: "Sangria do caixa",
};

/** Quem pode autorizar (só nome e vínculo). */
export interface Autorizador {
  membershipId: string;
  name: string;
}

export function ehListaDeAutorizadores(v: unknown): v is { approvers: Autorizador[] } {
  if (typeof v !== "object" || v === null) return false;
  const lista = (v as { approvers?: unknown }).approvers;
  if (!Array.isArray(lista)) return false;
  return lista.every((a: unknown) => {
    if (typeof a !== "object" || a === null) return false;
    const item = a as Record<string, unknown>;
    return typeof item.membershipId === "string" && typeof item.name === "string";
  });
}

export const caminhoDosAutorizadores = (tenantId: string, acao: AcaoAutorizavel) =>
  `/tenants/${encodeURIComponent(tenantId)}/approvals/approvers?action=${acao}`;

/** O que vai no corpo da operação. */
export interface Aprovacao {
  approverMembershipId: string;
  password: string;
}

/** Pronta para enviar: alguém escolhido e a senha digitada. */
export function aprovacaoPronta(a: { autorizador: string; senha: string }): Aprovacao | null {
  if (!a.autorizador || !a.senha) return null;
  return { approverMembershipId: a.autorizador, password: a.senha };
}

/** Recusa da operação com autorização, em linguagem de quem está no balcão.
 * A recusa do servidor não diz o motivo (senha, permissão ou pessoa): a tela
 * também não adivinha. */
export function mensagemDaAutorizacao(r: Exclude<ResultadoAcao<unknown>, { tipo: "ok" }>): string {
  if (r.tipo === "proibido" && r.codigo === "AUTORIZACAO_INVALIDA") {
    return "Autorização não aceita. Confira quem autoriza e peça para a pessoa digitar a senha de novo.";
  }
  if (r.tipo === "limite") return "Muitas tentativas de autorização recusadas. Aguarde alguns minutos antes de tentar de novo.";
  if (r.tipo === "conflito" && r.codigo === "AUTORIZACAO_NAO_SE_APLICA") {
    return "Esta operação não pede mais autorização para você. Atualize a página.";
  }
  if (r.tipo === "conflito" && r.codigo === "CAIXA_NAO_ABERTO") return MENSAGEM_CAIXA_NAO_ABERTO;
  if (r.tipo === "conflito" && r.codigo === "CAIXA_OBRIGATORIO_NO_PDV") return MENSAGEM_CAIXA_OBRIGATORIO_NO_PDV;
  return mensagemDoResultado(r);
}
