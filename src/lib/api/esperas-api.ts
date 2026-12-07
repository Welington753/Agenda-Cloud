// Venda em espera (docs/plans/pdv-balcao.md, seção 3.4): o contrato das
// rotas /tenants/:id/sales/drafts. Validação de forma em cada resposta, como
// em vendas-api.ts.
import type { UnidadeEstoque } from "@/lib/estoque/quantidade";
import { caminhoVendas, ehClienteDaBusca, type ClienteDaBusca, type CorpoDaVenda, type CorpoDaVendaDigitada, type TipoDeVenda } from "./vendas-api";

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const texto = (v: unknown): v is string => typeof v === "string";
const inteiro = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const talvez = <T>(guarda: (v: unknown) => v is T) => (v: unknown): v is T | null => v === null || guarda(v);
const TIPOS: readonly unknown[] = ["PRODUTOS", "DIGITADA"];
const UNIDADES: readonly unknown[] = ["UN", "CX", "PCT", "FR", "G", "ML", "KG", "L"];
const id = encodeURIComponent;
/** Venda em espera (docs/plans/pdv-balcao.md, seção 3.4): um carrinho do
 * Balcão ou uma venda digitada guardados no servidor. Não é venda: sem
 * estoque, recebimento ou caixa. `own`: guardada por quem está conectado. */
export interface ResumoDaEspera {
  id: string;
  number: number;
  kind: TipoDeVenda;
  version: number;
  own: boolean;
  createdBy: { name: string };
  updatedBy: { name: string };
  createdAt: string;
  updatedAt: string;
  consumer: { id: string; name: string } | null;
  itemCount: number;
  /** O total guardado, só para reconhecer a espera (`null` sem preço). */
  totalCents: number | null;
  description: string | null;
}

export type CodigoDaMudanca =
  | "PRECO_ALTERADO"
  | "PRODUTO_INDISPONIVEL"
  | "PRODUTO_PAUSADO_NO_PDV"
  | "UNIDADE_ALTERADA"
  | "SALDO_INSUFICIENTE"
  | "PRECO_DIGITADO_DESCARTADO"
  | "PRECO_DIGITADO_COM_AUTORIZACAO";

export interface MudancaDaEspera {
  productId: string;
  name: string;
  code: CodigoDaMudanca;
  fromCents?: number | null;
  toCents?: number | null;
}

export interface LinhaDaEspera {
  productId: string;
  name: string;
  unit: UnidadeEstoque;
  quantityMilli: number;
  savedSuggestedPriceCents: number | null;
  salePriceCents: number | null;
  /** Só volta para quem pode alterar o preço agora. */
  manualPriceCents: number | null;
  visible: boolean;
  enough: boolean;
  balanceMilli?: number;
  category: { id: string; name: string };
  subcategory: { id: string; name: string } | null;
}

export interface EsperaRetomada extends Omit<ResumoDaEspera, "consumer"> {
  consumer: ClienteDaBusca | null;
  lines: LinhaDaEspera[];
  amountCents: number | null;
  changes: MudancaDaEspera[];
}

const CODIGOS_DE_MUDANCA: readonly unknown[] = [
  "PRECO_ALTERADO",
  "PRODUTO_INDISPONIVEL",
  "PRODUTO_PAUSADO_NO_PDV",
  "UNIDADE_ALTERADA",
  "SALDO_INSUFICIENTE",
  "PRECO_DIGITADO_DESCARTADO",
  "PRECO_DIGITADO_COM_AUTORIZACAO",
];
const ehNome = (v: unknown): v is { name: string } => objeto(v) && texto(v.name);
const ehIdNome = (v: unknown): v is { id: string; name: string } => objeto(v) && texto(v.id) && texto(v.name);

function camposDoResumo(v: Record<string, unknown>): boolean {
  return (
    texto(v.id) &&
    inteiro(v.number) &&
    TIPOS.includes(v.kind) &&
    inteiro(v.version) &&
    typeof v.own === "boolean" &&
    ehNome(v.createdBy) &&
    ehNome(v.updatedBy) &&
    texto(v.createdAt) &&
    texto(v.updatedAt) &&
    inteiro(v.itemCount) &&
    talvez(inteiro)(v.totalCents) &&
    talvez(texto)(v.description)
  );
}

export function ehResumoDaEspera(v: unknown): v is ResumoDaEspera {
  return objeto(v) && camposDoResumo(v) && talvez(ehIdNome)(v.consumer);
}

export function ehListaDeEsperas(v: unknown): v is { drafts: ResumoDaEspera[] } {
  return objeto(v) && Array.isArray(v.drafts) && v.drafts.every(ehResumoDaEspera);
}

function ehLinhaDaEspera(v: unknown): v is LinhaDaEspera {
  return (
    objeto(v) &&
    texto(v.productId) &&
    texto(v.name) &&
    UNIDADES.includes(v.unit) &&
    inteiro(v.quantityMilli) &&
    talvez(inteiro)(v.savedSuggestedPriceCents) &&
    talvez(inteiro)(v.salePriceCents) &&
    talvez(inteiro)(v.manualPriceCents) &&
    typeof v.visible === "boolean" &&
    typeof v.enough === "boolean" &&
    (v.balanceMilli === undefined || inteiro(v.balanceMilli)) &&
    ehIdNome(v.category) &&
    talvez(ehIdNome)(v.subcategory)
  );
}

function ehMudancaDaEspera(v: unknown): v is MudancaDaEspera {
  return (
    objeto(v) &&
    texto(v.productId) &&
    texto(v.name) &&
    CODIGOS_DE_MUDANCA.includes(v.code) &&
    (v.fromCents === undefined || talvez(inteiro)(v.fromCents)) &&
    (v.toCents === undefined || talvez(inteiro)(v.toCents))
  );
}

export function ehEsperaRetomada(v: unknown): v is EsperaRetomada {
  return (
    objeto(v) &&
    camposDoResumo(v) &&
    talvez(ehClienteDaBusca)(v.consumer) &&
    Array.isArray(v.lines) &&
    v.lines.every(ehLinhaDaEspera) &&
    talvez(inteiro)(v.amountCents) &&
    Array.isArray(v.changes) &&
    v.changes.every(ehMudancaDaEspera) &&
    (v.kind === "DIGITADA" ? inteiro(v.amountCents) && v.lines.length === 0 : v.lines.length > 0)
  );
}

/** `{ draft }` de retomar. */
export function ehLeituraDaEspera(v: unknown): v is { draft: EsperaRetomada } {
  return objeto(v) && ehEsperaRetomada(v.draft);
}

/** `{ created, draft }` de guardar e `{ updated, draft }` de atualizar. */
export function ehEsperaGravada(v: unknown): v is { draft: EsperaRetomada } {
  return objeto(v) && (typeof v.created === "boolean" || typeof v.updated === "boolean") && ehEsperaRetomada(v.draft);
}

export function ehEsperaDescartada(v: unknown): v is { discarded: true; id: string } {
  return objeto(v) && v.discarded === true && texto(v.id);
}

export const caminhoEsperas = (tenantId: string) => `${caminhoVendas(tenantId)}/drafts`;
export const caminhoDaEspera = (tenantId: string, draftId: string) => `${caminhoEsperas(tenantId)}/${id(draftId)}`;
export const caminhoDescartarEspera = (tenantId: string, draftId: string) => `${caminhoDaEspera(tenantId, draftId)}/discard`;

/** A espera de onde a venda sai, com a versão retomada. */
export interface ReferenciaDaEspera {
  id: string;
  version: number;
}

/** Corpo da venda (ou da venda digitada) confirmada a partir de uma espera
 * retomada: `draft` leva a espera e a versão lida. */
export interface ComEspera {
  draft?: ReferenciaDaEspera;
}

export type CorpoDaEspera =
  | ({ kind: "PRODUTOS" } & Pick<CorpoDaVenda, "requestKey" | "consumerId" | "items">)
  | ({ kind: "DIGITADA" } & CorpoDaVendaDigitada);
