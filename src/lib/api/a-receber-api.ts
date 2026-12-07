// Cliente da lista "A receber" (`GET sales/receivable`;
// docs/plans/permissoes-individuais.md, seção 2.5): vendas ativas sem
// recebimento ativo, no alcance de receber desta pessoa, que o servidor
// calcula (as próprias e, com a concessão, as de outras pessoas). Só o nome do
// cliente: nunca telefone, e-mail, recebimentos de outras pessoas,
// cancelamento ou estorno. Receber usa a rota de sempre (vendas-api.ts).
import type { UnidadeEstoque } from "@/lib/estoque/quantidade";
import { caminhoVendas, type Pessoa, type TipoDeVenda } from "./vendas-api";

export interface VendaAReceber {
  id: string;
  kind: TipoDeVenda;
  totalCents: number;
  recordedAt: string;
  localDate: string;
  recordedBy: Pessoa;
  consumer: Pessoa | null;
  items: { productName: string; unit: UnidadeEstoque; quantityMilli: number; unitPriceCents: number; lineTotalCents: number }[];
}

export interface ListaAReceber {
  sales: VendaAReceber[];
  nextCursor: string | null;
}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const texto = (v: unknown): v is string => typeof v === "string";
const inteiro = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const ehPessoa = (v: unknown): v is Pessoa => objeto(v) && texto(v.id) && texto(v.name);

function ehVendaAReceber(v: unknown): v is VendaAReceber {
  return (
    objeto(v) &&
    texto(v.id) &&
    (v.kind === "PRODUTOS" || v.kind === "DIGITADA") &&
    inteiro(v.totalCents) &&
    texto(v.recordedAt) &&
    texto(v.localDate) &&
    ehPessoa(v.recordedBy) &&
    (v.consumer === null || ehPessoa(v.consumer)) &&
    Array.isArray(v.items) &&
    v.items.every((i) => objeto(i) && texto(i.productName) && texto(i.unit) && inteiro(i.quantityMilli) && inteiro(i.unitPriceCents) && inteiro(i.lineTotalCents))
  );
}

export function ehListaAReceber(v: unknown): v is ListaAReceber {
  return objeto(v) && Array.isArray(v.sales) && v.sales.every(ehVendaAReceber) && (v.nextCursor === null || texto(v.nextCursor));
}

/** Busca (opcional) pelo nome do cliente ou pelo identificador da venda,
 * inteiro ou parte: o filtro é do servidor, dentro do alcance. */
export function caminhoAReceber(tenantId: string, filtro: { q?: string; cursor?: string | null } = {}): string {
  const busca = new URLSearchParams();
  const q = filtro.q?.trim();
  if (q) busca.set("q", q);
  if (filtro.cursor) busca.set("cursor", filtro.cursor);
  const s = busca.toString();
  return `${caminhoVendas(tenantId)}/receivable${s ? `?${s}` : ""}`;
}
