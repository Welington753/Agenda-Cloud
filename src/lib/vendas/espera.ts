// Venda em espera (docs/plans/pdv-balcao.md, seção 3.4): regras puras da
// tela. Quem decide é o servidor (backend/src/sales/sale-drafts.service.ts):
// alcance, preços, saldo e versão são conferidos em toda requisição.
//
// - Guardar leva o carrinho como está (linhas, quantidades, preço visto e o
//   preço digitado) ou a venda digitada (valor, descrição, cliente). Nada é
//   vendido, baixado, recebido ou lançado no caixa.
// - Retomar devolve os produtos como estão AGORA: o preço sugerido atual e a
//   lista do que mudou. O preço digitado só volta para quem pode alterar o
//   preço agora; com "somente com autorização", ela é pedida de novo na
//   confirmação (nunca reaproveitada).
// - A espera retomada continua guardada até a confirmação ou o descarte;
//   guardar de novo atualiza a mesma espera, com a versão lida.
import type { ResultadoAcao } from "@/lib/administracao/api-contas";
import { caminhoDaEspera, caminhoEsperas, type CorpoDaEspera, type EsperaRetomada, type LinhaDaEspera, type MudancaDaEspera, type ResumoDaEspera } from "@/lib/api/esperas-api";
import type { ClienteDaBusca, TipoDeVenda } from "@/lib/api/vendas-api";
import type { LugarNoCarrinho } from "@/lib/balcao/navegacao";
import { quantidadeParaCampo } from "@/lib/estoque/quantidade";
import { formatarHora, formatarMoeda } from "@/lib/format";
import { centavosParaCampo } from "@/lib/servicos/dinheiro";
import type { CarrinhoAvaliado, LinhaDoCarrinho } from "./carrinho";
import { corpoDaVendaDigitada, ROTULO_VENDA_DIGITADA } from "./venda-digitada";

/** A espera aberta no carrinho: a versão lida vai na atualização e na
 * confirmação (outra tela que mudou antes leva a 409, nunca a sobrescrita). */
export interface EsperaAberta {
  id: string;
  number: number;
  version: number;
  kind: TipoDeVenda;
  own: boolean;
  createdBy: string;
  createdAt: string;
}

export function esperaAberta(e: Pick<ResumoDaEspera, "id" | "number" | "version" | "kind" | "own" | "createdBy" | "createdAt">): EsperaAberta {
  return { id: e.id, number: e.number, version: e.version, kind: e.kind, own: e.own, createdBy: e.createdBy.name, createdAt: e.createdAt };
}

/** "Espera 3" e, na de outra pessoa, de quem é. */
export function tituloDaEspera(e: { number: number; own: boolean; createdBy: string | { name: string } }): string {
  const nome = typeof e.createdBy === "string" ? e.createdBy : e.createdBy.name;
  return e.own ? `Espera ${e.number}` : `Espera ${e.number} · de ${nome}`;
}

/** A linha de detalhe da lista: cliente, itens (ou a descrição) e total. */
export function detalheDaEspera(e: Pick<ResumoDaEspera, "kind" | "consumer" | "itemCount" | "totalCents" | "description">): string {
  const cliente = e.consumer ? e.consumer.name : "Sem cliente";
  const oQue =
    e.kind === "DIGITADA"
      ? e.description
        ? `${ROTULO_VENDA_DIGITADA} · ${e.description}`
        : ROTULO_VENDA_DIGITADA
      : e.itemCount === 1
        ? "1 item"
        : `${e.itemCount} itens`;
  const total = e.totalCents === null ? "sem total" : formatarMoeda(e.totalCents);
  return `${cliente} · ${oQue} · ${total}`;
}

export function horaDaEspera(iso: string): string {
  return `guardada às ${formatarHora(iso)}`;
}

/** O carrinho do Balcão a partir da espera retomada: preço sugerido ATUAL;
 * o preço digitado, quando o servidor o devolveu (quem pode alterar o preço
 * agora). Cada mudança fica marcada na linha. */
export function carrinhoDaEspera(espera: EsperaRetomada): { linhas: LinhaDoCarrinho[]; lugares: Record<string, LugarNoCarrinho> } {
  const lugares: Record<string, LugarNoCarrinho> = {};
  const linhas = espera.lines.map((l): LinhaDoCarrinho => {
    lugares[l.productId] = { categoriaId: l.category.id, subcategoriaId: l.subcategory?.id ?? null };
    return {
      productId: l.productId,
      nome: l.name,
      unidade: l.unit,
      sugeridoCentavos: l.salePriceCents,
      quantidade: quantidadeParaCampo(l.quantityMilli),
      preco: centavosParaCampo(l.manualPriceCents ?? l.salePriceCents),
      aviso: avisoDaLinha(l, espera.changes),
    };
  });
  return { linhas, lugares };
}

function avisoDaLinha(l: LinhaDaEspera, mudancas: readonly MudancaDaEspera[]): string | null {
  const daLinha = mudancas.filter((m) => m.productId === l.productId);
  const textos = daLinha.map(textoDaMudanca);
  return textos.length ? textos.join(" ") : null;
}

const preco = (c: number | null | undefined) => (c === null || c === undefined ? "sem preço" : formatarMoeda(c));

/** Uma mudança desde a espera, em uma frase (sem o nome do produto). */
export function textoDaMudanca(m: MudancaDaEspera): string {
  switch (m.code) {
    case "PRECO_ALTERADO":
      return `O preço sugerido mudou de ${preco(m.fromCents)} para ${preco(m.toCents)}.`;
    case "PRODUTO_INDISPONIVEL":
      return "Não está mais disponível no Balcão: tire da venda.";
    case "PRODUTO_PAUSADO_NO_PDV":
      return "Retirado do PDV no Estoque: tire da venda para confirmar os outros itens.";
    case "UNIDADE_ALTERADA":
      return "A unidade do produto mudou: confira a quantidade.";
    case "SALDO_INSUFICIENTE":
      return "Saldo insuficiente para esta quantidade agora.";
    case "PRECO_DIGITADO_DESCARTADO":
      return `O preço digitado (${preco(m.fromCents)}) não volta: sua conta não altera preço. Vale o sugerido.`;
    case "PRECO_DIGITADO_COM_AUTORIZACAO":
      return `Preço digitado (${preco(m.toCents)}): a confirmação pede nova autorização.`;
  }
}

/** Resumo para o aviso da retomada: quantas linhas mudaram. */
export function resumoDasMudancas(mudancas: readonly MudancaDaEspera[]): string | null {
  if (!mudancas.length) return null;
  const produtos = new Set(mudancas.map((m) => m.productId)).size;
  return produtos === 1 ? "1 produto mudou desde a espera: veja o aviso na linha." : `${produtos} produtos mudaram desde a espera: veja os avisos nas linhas.`;
}

/** Corpo de guardar (ou atualizar) a espera de produtos: as linhas que
 * fecham. `null` enquanto alguma linha não fecha (a pessoa corrige antes). */
export function corpoDaEsperaDeProdutos(avaliado: CarrinhoAvaliado, consumerId: string | null, requestKey: string): CorpoDaEspera | null {
  if (!avaliado.linhas.length || avaliado.linhas.some((l) => l.erro)) return null;
  return {
    kind: "PRODUTOS",
    requestKey,
    consumerId,
    items: avaliado.linhas.map((l) => ({
      productId: l.productId,
      quantityMilli: l.quantidadeMilli!,
      expectedUnit: l.unidade,
      expectedSuggestedPriceCents: l.sugeridoCentavos,
      unitPriceCents: l.precoCentavos!,
    })),
  };
}

/** Corpo de guardar a venda digitada: as mesmas regras da venda. */
export function corpoDaEsperaDigitada(campos: { valor: string; descricao: string; consumerId: string | null }, requestKey: string): CorpoDaEspera | null {
  const corpo = corpoDaVendaDigitada(campos, requestKey);
  return corpo ? { kind: "DIGITADA", ...corpo } : null;
}

/** Campos da venda digitada a partir da espera retomada. */
export function camposDaEsperaDigitada(espera: EsperaRetomada): { valor: string; descricao: string; cliente: ClienteDaBusca | null } {
  return { valor: centavosParaCampo(espera.amountCents), descricao: espera.description ?? "", cliente: espera.consumer };
}

/** Onde a recusa aconteceu: a mesma recusa pede um próximo passo diferente. */
export type AcaoDaEspera = "guardar" | "retomar" | "descartar" | "confirmar";

/** Recusas próprias da espera; `null` para as outras (a tela usa a mensagem
 * de sempre). Sem "Nada foi gravado": quem mostra acrescenta. */
export function mensagemDaEspera(r: Exclude<ResultadoAcao<unknown>, { tipo: "ok" }>, acao: AcaoDaEspera): string | null {
  if (ehEsperaAlterada(r)) {
    return acao === "descartar"
      ? "Esta espera foi alterada em outra tela. A lista foi atualizada: confira antes de descartar."
      : "Esta espera foi alterada em outra tela. Abra a versão atual para continuar.";
  }
  if (ehEsperaInexistente(r)) {
    const base = "Esta espera não existe mais: pode ter sido concluída ou descartada em outra tela.";
    if (acao === "confirmar") return `${base} Confira em Vendas antes de confirmar de novo: confirmar agora registra uma venda nova.`;
    return base;
  }
  const encerrada = esperaEncerrada(r);
  if (encerrada) {
    const numero = encerrada.numero === null ? "Esta espera" : `A Espera ${encerrada.numero}`;
    return `${numero} já tinha sido guardada e depois foi ${encerrada.desfecho}, em outra tela.`;
  }
  if (r.tipo === "conflito" && r.codigo === "CHAVE_REUTILIZADA") return "Este envio já foi usado com outros dados. Recarregue a página.";
  return null;
}

export function ehEsperaAlterada(r: ResultadoAcao<unknown>): boolean {
  return r.tipo === "conflito" && r.codigo === "ESPERA_ALTERADA";
}

export function ehEsperaInexistente(r: ResultadoAcao<unknown>): boolean {
  return r.tipo === "nao-encontrado" && r.codigo === "ESPERA_NAO_ENCONTRADA";
}

/** O pedido de guardar é de uma espera que já virou venda ou foi descartada
 * (409 `ESPERA_ENCERRADA`): o número e o que houve, para a mensagem. */
export function esperaEncerrada(r: ResultadoAcao<unknown>): { numero: number | null; desfecho: string } | null {
  if (r.tipo !== "conflito" || r.codigo !== "ESPERA_ENCERRADA") return null;
  const d = (typeof r.dados === "object" && r.dados !== null ? r.dados : {}) as { number?: unknown; outcome?: unknown };
  return {
    numero: typeof d.number === "number" ? d.number : null,
    desfecho: d.outcome === "CONCLUIDA" ? "concluída em venda" : d.outcome === "DESCARTADA" ? "descartada" : "encerrada",
  };
}

/** Guardar não é mais possível naquela espera. Guardar o que está na tela cria
 * OUTRA espera, e isso só por um botão próprio: nunca repetindo o pedido. */
export function guardarCriaOutraEspera(r: ResultadoAcao<unknown>): boolean {
  return ehEsperaInexistente(r) || esperaEncerrada(r) !== null;
}

/** Endereço da tela que retoma a espera do tipo (a da venda digitada ou o
 * Balcão), com a espera a abrir. */
export function enderecoParaRetomar(kind: TipoDeVenda, draftId: string, rotas: { balcao: string; digitada: string }): string {
  return `${kind === "DIGITADA" ? rotas.digitada : rotas.balcao}?espera=${encodeURIComponent(draftId)}`;
}

/** O pedido de guardar: cria a espera, ou atualiza a aberta (do mesmo tipo)
 * com a versão lida. */
export interface PedidoDeGuardar {
  caminho: string;
  metodo: "POST" | "PUT";
  corpo: CorpoDaEspera | (CorpoDaEspera & { expectedVersion: number });
}

export function pedidoDeGuardar(tenantId: string, aberta: EsperaAberta | null, corpo: CorpoDaEspera): PedidoDeGuardar {
  if (aberta && aberta.kind === corpo.kind) {
    return { caminho: caminhoDaEspera(tenantId, aberta.id), metodo: "PUT", corpo: { ...corpo, expectedVersion: aberta.version } };
  }
  return { caminho: caminhoEsperas(tenantId), metodo: "POST", corpo };
}

/** O aviso depois de guardar. */
export function avisoDeGuardada(espera: Pick<ResumoDaEspera, "number" | "updatedAt">, atualizou: boolean, oQue: "Carrinho" | "Venda digitada"): string {
  const hora = formatarHora(espera.updatedAt);
  if (atualizou) return `Espera ${espera.number} atualizada às ${hora}. Nada foi vendido nem baixado.`;
  const guardado = oQue === "Carrinho" ? "Carrinho guardado" : "Venda digitada guardada";
  return `${guardado} como Espera ${espera.number} às ${hora}. Nada foi vendido nem baixado.`;
}

/** A faixa da retomada: a espera, a hora e o que mudou. */
export function faixaDaRetomada(espera: Pick<EsperaRetomada, "number" | "own" | "createdBy" | "createdAt" | "changes">): string {
  const mudou = resumoDasMudancas(espera.changes);
  const base = `Retomada a ${tituloDaEspera(espera)} (${horaDaEspera(espera.createdAt)}). Confira disponibilidade e preços antes de confirmar.`;
  return mudou ? `${base} ${mudou}` : base;
}
