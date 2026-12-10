// Regras de tela do caixa (docs/plans/permissoes-individuais.md, seção 4;
// layout do protótipo do PDV, docs/plans/pdv-balcao.md, seção 9). Módulo
// puro, sem React. A tela só mostra e confere o formato; quem decide é o
// servidor, em toda requisição.
import type { ResultadoAcao } from "@/lib/administracao/api-contas";
import { mensagemDoResultado } from "@/lib/administracao/api-contas";
import type { EscolhaDaAtivacao, MovimentoDoCaixa, NivelDaSangria, PessoaDaAtivacao, ResumoDoCaixa } from "@/lib/api/caixa-api";
import { ROTULO_FORMA, type FormaDePagamento } from "@/lib/api/recebimentos-api";
import { formatarMoeda } from "@/lib/format";
import { precoParaCentavos } from "@/lib/servicos/dinheiro";
import { MENSAGEM_CAIXA_NAO_ABERTO, MENSAGEM_CAIXA_OBRIGATORIO_NO_PDV } from "@/lib/vendas/apresentacao";

/** Recusa de recebimento ou estorno (venda ou atendimento): sem caixa aberto,
 * a explicação do caixa; o resto, a mensagem de sempre. */
export function mensagemDeRecebimento(r: Exclude<ResultadoAcao<unknown>, { tipo: "ok" }>): string {
  if (r.tipo === "conflito" && r.codigo === "CAIXA_NAO_ABERTO") return MENSAGEM_CAIXA_NAO_ABERTO;
  if (r.tipo === "conflito" && r.codigo === "CAIXA_OBRIGATORIO_NO_PDV") return MENSAGEM_CAIXA_OBRIGATORIO_NO_PDV;
  return mensagemDoResultado(r);
}

/** Estado do controle em Configurações > Caixa. Com o caixa obrigatório no PDV
 * (`pdvCashRequired`, ausente numa API anterior), desativado quer dizer que
 * ninguém recebe vendas pelo PDV, e o controle ativo não desliga
 * (docs/plans/caixa-obrigatorio-no-pdv.md, seções 3.1 e 3.3). */
export function textoDoControleDesativado(pdvCashRequired: boolean | undefined): string {
  return pdvCashRequired
    ? "Desativado. Com o PDV contratado, receber e estornar vendas exigem o controle de caixa ativo e o caixa aberto de quem recebe."
    : "Desativado. Recebimentos e estornos funcionam como sempre, sem caixa.";
}

export const TEXTO_CONTROLE_OBRIGATORIO = "Com o PDV contratado, o controle de caixa não pode ser desligado.";

/** O botão de desativar só aparece quando a API aceitaria. */
export function podeOferecerDesativacao(estado: { enabled: boolean; pdvCashRequired?: boolean }): boolean {
  return estado.enabled && estado.pdvCashRequired !== true;
}

/** Valor digitado ("100,00") em centavos. `vazio`: o que o campo vazio vale
 * (o valor inicial vazio é zero; um valor obrigatório vazio não serve). */
export function valorDoCampo(texto: string, vazio: number | null): { ok: true; centavos: number } | { ok: false; erro: string } {
  const r = precoParaCentavos(texto);
  if (!r.ok) return { ok: false, erro: r.erro };
  if (r.centavos === null) return vazio === null ? { ok: false, erro: "Informe um valor." } : { ok: true, centavos: vazio };
  return { ok: true, centavos: r.centavos };
}

/** Diferença do fechamento em linguagem do balcão. Sem contagem, desconhecida. */
export function textoDaDiferenca(diferenca: number | null): string {
  if (diferenca === null) return "Desconhecida (encerrado sem conferência)";
  if (diferenca === 0) return "Sem diferença";
  return `${diferenca < 0 ? "Falta" : "Sobra"} ${formatarMoeda(Math.abs(diferenca))}`;
}

export function tomDaDiferenca(diferenca: number | null): "zero" | "falta" | "sobra" | "desconhecida" {
  if (diferenca === null) return "desconhecida";
  if (diferenca === 0) return "zero";
  return diferenca < 0 ? "falta" : "sobra";
}

/** As linhas da gaveta, na ordem do protótipo (só dinheiro). */
export function linhasDaGaveta(r: ResumoDoCaixa): { rotulo: string; valor: number; sinal: "+" | "−" | "=" | "" }[] {
  return [
    { rotulo: "Valor inicial", valor: r.openingCents, sinal: "" },
    { rotulo: "Recebido em dinheiro (troco já descontado)", valor: r.cashReceivedCents, sinal: "+" },
    { rotulo: "Estornos em dinheiro", valor: r.cashRefundedCents, sinal: "−" },
    { rotulo: `Entradas (${Math.max(r.entriesCount, 0)})`, valor: r.entriesCents, sinal: "+" },
    { rotulo: `Sangrias (${Math.max(r.withdrawalsCount, 0)})`, valor: r.withdrawalsCents, sinal: "−" },
    { rotulo: "Esperado na gaveta", valor: r.expectedCashCents, sinal: "=" },
  ];
}

export const ROTULO_DO_MOVIMENTO: Record<MovimentoDoCaixa["kind"], string> = {
  RECEBIMENTO: "Recebimento",
  ESTORNO: "Estorno",
  ENTRADA: "Entrada",
  SANGRIA: "Sangria",
};

export function rotuloDaForma(metodo: string): string {
  return ROTULO_FORMA[metodo as FormaDePagamento] ?? metodo;
}

/** O que o movimento faz na gaveta: só dinheiro entra ou sai dela. */
export function efeitoNaGaveta(m: Pick<MovimentoDoCaixa, "kind" | "method" | "amountCents">): { tipo: "mais" | "menos" | "fora"; valor: number } {
  if (m.method !== "DINHEIRO") return { tipo: "fora", valor: 0 };
  return { tipo: m.kind === "RECEBIMENTO" || m.kind === "ENTRADA" ? "mais" : "menos", valor: m.amountCents };
}

/** Detalhe de uma linha do movimento. */
export function detalheDoMovimento(m: MovimentoDoCaixa): string {
  const por = ` · por ${m.actor.name}${m.approvedBy ? `, autorizado por ${m.approvedBy.name}` : ""}`;
  if (m.kind === "ENTRADA" || m.kind === "SANGRIA") return `${m.note ?? "Sem observação"}${por}`;
  const origem = m.origin === "ATENDIMENTO" ? "Atendimento" : "Venda";
  if (m.kind === "ESTORNO") return `${origem}${m.refundReason ? ` · ${m.refundReason}` : ""}${por}`;
  const troco = m.tenderedCents !== null && m.changeCents !== null ? ` · entregue ${formatarMoeda(m.tenderedCents)}, troco ${formatarMoeda(m.changeCents)}` : "";
  return `${origem}${troco}${por}`;
}

/** Troco do recebimento em dinheiro, a partir do que a pessoa digitou. */
export function trocoDoRecebimento(entregueTexto: string, totalCents: number): { ok: true; entregue: number | null; troco: number | null } | { ok: false; erro: string } {
  if (!entregueTexto.trim()) return { ok: true, entregue: null, troco: null };
  const r = valorDoCampo(entregueTexto, null);
  if (!r.ok) return r;
  if (r.centavos < totalCents) return { ok: false, erro: "O valor entregue não pode ser menor que o total." };
  return { ok: true, entregue: r.centavos, troco: r.centavos - totalCents };
}

/** Rótulo da sangria conforme o nível da pessoa. */
export function rotuloDaSangria(nivel: NivelDaSangria): string {
  return nivel === "COM_AUTORIZACAO" ? "Sangria (com autorização)" : "Sangria";
}

// ------------------------------------------------------------ ativação

export type EscolhaNaTela =
  | { escolha: null }
  | { escolha: "CAIXA"; fechar: boolean; entrada: boolean; sangria: NivelDaSangria }
  | { escolha: "SEM_CAIXA" };

/** O que cada pessoa faz hoje, em texto curto. */
export function oQueRecebe(p: PessoaDaAtivacao): string {
  const partes: string[] = [];
  if (p.receives.salesReceive) partes.push("recebe vendas");
  if (p.receives.salesRefund) partes.push(p.receives.salesRefund === "DIRETO" ? "estorna vendas" : "estorna vendas com autorização");
  if (p.receives.appointmentsReceive) partes.push("recebe atendimentos");
  if (p.receives.appointmentsRefund) partes.push(p.receives.appointmentsRefund === "DIRETO" ? "estorna atendimentos" : "estorna atendimentos com autorização");
  return partes.join(", ");
}

/** Pessoas ainda sem escolha (a ativação nunca retira acesso por omissão). */
export function pendentesDaAtivacao(pessoas: readonly PessoaDaAtivacao[], escolhas: Readonly<Record<string, EscolhaNaTela>>): PessoaDaAtivacao[] {
  return pessoas.filter((p) => (escolhas[p.membershipId]?.escolha ?? null) === null);
}

/** As escolhas no formato do corpo; `null` enquanto alguém está sem escolha. */
export function escolhasDoCorpo(pessoas: readonly PessoaDaAtivacao[], escolhas: Readonly<Record<string, EscolhaNaTela>>): EscolhaDaAtivacao[] | null {
  if (pendentesDaAtivacao(pessoas, escolhas).length) return null;
  return pessoas.map((p) => {
    const e = escolhas[p.membershipId] as Exclude<EscolhaNaTela, { escolha: null }>;
    if (e.escolha === "SEM_CAIXA") return { membershipId: p.membershipId, choice: "SEM_CAIXA" as const };
    return { membershipId: p.membershipId, choice: "CAIXA" as const, close: e.fechar, entry: e.entrada, withdrawal: e.sangria };
  });
}

/** Resumo antes de confirmar: quem passa a operar caixa e quem deixa de
 * receber e estornar. */
export function resumoDaAtivacao(
  pessoas: readonly PessoaDaAtivacao[],
  escolhas: Readonly<Record<string, EscolhaNaTela>>,
): { comCaixa: string[]; semCaixa: string[]; semFechar: string[] } {
  const com = pessoas.filter((p) => escolhas[p.membershipId]?.escolha === "CAIXA");
  return {
    comCaixa: com.map((p) => p.name),
    semCaixa: pessoas.filter((p) => escolhas[p.membershipId]?.escolha === "SEM_CAIXA").map((p) => p.name),
    semFechar: com.filter((p) => !(escolhas[p.membershipId] as { fechar: boolean }).fechar).map((p) => p.name),
  };
}

// ------------------------------------------------------------ recusas

/** Recusa das operações do caixa, pelo `code` (nunca pelo texto). */
export function mensagemDoCaixa(r: Exclude<ResultadoAcao<unknown>, { tipo: "ok" }>): string {
  if (r.tipo === "conflito") {
    switch (r.codigo) {
      case "CAIXA_NAO_ABERTO":
        return MENSAGEM_CAIXA_NAO_ABERTO;
      case "CAIXA_JA_ABERTO":
        return "Você já tem um caixa aberto. Atualize a página.";
      case "CAIXA_FECHADO":
        return "Este caixa já foi fechado. Atualize a página.";
      case "CONFERENCIA_DESATUALIZADA":
        return "Houve movimento no caixa depois da conferência. Confira os valores de novo antes de fechar.";
      case "SANGRIA_MAIOR_QUE_A_GAVETA":
        return "A sangria não pode ser maior que o dinheiro esperado na gaveta.";
      case "CONTROLE_DE_CAIXA_INATIVO":
        return "O controle de caixa não está ativo neste estabelecimento.";
      case "CHAVE_REUTILIZADA":
        return "Este envio já foi usado com outros valores. Atualize a página antes de tentar de novo.";
      case "ATIVACAO_INCOMPLETA":
        return "Escolha, para cada pessoa da lista, se passa a operar caixa ou deixa de receber e estornar.";
      case "EQUIPE_ALTERADA":
        return "A equipe mudou desde a conferência. A lista foi atualizada: confira de novo antes de ativar.";
      case "CAIXAS_ABERTOS":
        return "Para desativar, todos os caixas precisam estar fechados.";
      case "CONTROLE_DE_CAIXA_OBRIGATORIO":
        return TEXTO_CONTROLE_OBRIGATORIO;
      case "ATIVACAO_INDISPONIVEL":
        return "A ativação do controle de caixa ainda não foi liberada.";
      default:
        break;
    }
  }
  if (r.tipo === "nao-encontrado") return "Caixa não encontrado, ou fora do que sua conta pode ver.";
  if (r.tipo === "reautenticar") return "A senha não foi confirmada. Nada foi alterado.";
  return mensagemDoResultado(r);
}
