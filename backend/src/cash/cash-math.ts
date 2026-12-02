// Contas do caixa (docs/plans/permissoes-individuais.md, seções 4.4 e 4.8).
// Função pura, a mesma para o caixa aberto (valores até agora) e para a
// fotografia gravada no fechamento.
//
// - Recebido bruto: todos os recebimentos do caixa, de qualquer forma e
//   origem; estornado: os estornos que saíram dele; líquido = bruto −
//   estornado.
// - Gaveta (só dinheiro): valor inicial + recebido em dinheiro − estornos em
//   dinheiro + entradas − sangrias. O valor de um recebimento já é o entregue
//   menos o troco: o troco nunca entra.
// - Vendido e ticket médio: só vendas válidas registradas neste caixa.
//   Atendimentos têm totais à parte e nunca entram no ticket médio.
// - Entrada e sangria não são venda: não entram no vendido nem no recebido.
export interface MovimentoParaConta {
  kind: 'RECEBIMENTO' | 'ESTORNO' | 'ENTRADA' | 'SANGRIA';
  origin: 'VENDA' | 'ATENDIMENTO' | null;
  method: string;
  amountCents: number;
}

export interface VendasDoCaixa {
  /** Vendas válidas (ATIVA) registradas neste caixa. */
  count: number;
  totalCents: number;
  /** Delas, as que ainda não têm recebimento ativo. */
  receivableCount: number;
  receivableCents: number;
}

export interface TotalPorForma {
  origin: 'VENDA' | 'ATENDIMENTO';
  method: string;
  grossCents: number;
  grossCount: number;
  refundedCents: number;
  refundedCount: number;
}

export interface ResumoDoCaixa {
  openingCents: number;
  grossCents: number;
  grossCount: number;
  refundedCents: number;
  refundedCount: number;
  netCents: number;
  cashReceivedCents: number;
  cashRefundedCents: number;
  entriesCents: number;
  entriesCount: number;
  withdrawalsCents: number;
  withdrawalsCount: number;
  expectedCashCents: number;
  sales: VendasDoCaixa & { averageTicketCents: number | null };
  /** Atendimentos (Agenda) à parte: recebido e estornado. */
  appointments: { grossCents: number; refundedCents: number; count: number };
  byMethod: TotalPorForma[];
}

export const DINHEIRO = 'DINHEIRO';

export function resumoDoCaixa(openingCents: number, movimentos: readonly MovimentoParaConta[], vendas: VendasDoCaixa): ResumoDoCaixa {
  const soma = (f: (m: MovimentoParaConta) => boolean) => movimentos.filter(f).reduce((t, m) => t + m.amountCents, 0);
  const conta = (f: (m: MovimentoParaConta) => boolean) => movimentos.filter(f).length;
  const recebimento = (m: MovimentoParaConta) => m.kind === 'RECEBIMENTO';
  const estorno = (m: MovimentoParaConta) => m.kind === 'ESTORNO';
  const grossCents = soma(recebimento);
  const refundedCents = soma(estorno);
  const cashReceivedCents = soma((m) => recebimento(m) && m.method === DINHEIRO);
  const cashRefundedCents = soma((m) => estorno(m) && m.method === DINHEIRO);
  const entriesCents = soma((m) => m.kind === 'ENTRADA');
  const withdrawalsCents = soma((m) => m.kind === 'SANGRIA');

  const porChave = new Map<string, TotalPorForma>();
  for (const m of movimentos) {
    if (!m.origin || (m.kind !== 'RECEBIMENTO' && m.kind !== 'ESTORNO')) continue;
    const chave = `${m.origin}:${m.method}`;
    const t = porChave.get(chave) ?? { origin: m.origin, method: m.method, grossCents: 0, grossCount: 0, refundedCents: 0, refundedCount: 0 };
    if (m.kind === 'RECEBIMENTO') {
      t.grossCents += m.amountCents;
      t.grossCount += 1;
    } else {
      t.refundedCents += m.amountCents;
      t.refundedCount += 1;
    }
    porChave.set(chave, t);
  }
  const byMethod = [...porChave.values()].sort((a, b) => (a.origin + a.method).localeCompare(b.origin + b.method));

  return {
    openingCents,
    grossCents,
    grossCount: conta(recebimento),
    refundedCents,
    refundedCount: conta(estorno),
    netCents: grossCents - refundedCents,
    cashReceivedCents,
    cashRefundedCents,
    entriesCents,
    entriesCount: conta((m) => m.kind === 'ENTRADA'),
    withdrawalsCents,
    withdrawalsCount: conta((m) => m.kind === 'SANGRIA'),
    expectedCashCents: openingCents + cashReceivedCents - cashRefundedCents + entriesCents - withdrawalsCents,
    sales: { ...vendas, averageTicketCents: ticketMedio(vendas) },
    appointments: {
      grossCents: soma((m) => recebimento(m) && m.origin === 'ATENDIMENTO'),
      refundedCents: soma((m) => estorno(m) && m.origin === 'ATENDIMENTO'),
      count: conta((m) => recebimento(m) && m.origin === 'ATENDIMENTO'),
    },
    byMethod,
  };
}

/** Ticket médio de vendas, arredondado ao centavo (meio para cima). Sem venda,
 * não existe (nunca zero por suposição). */
export function ticketMedio(vendas: Pick<VendasDoCaixa, 'count' | 'totalCents'>): number | null {
  if (vendas.count === 0) return null;
  return Math.floor((vendas.totalCents * 2 + vendas.count) / (vendas.count * 2));
}

/** Versão da conferência (seção 4.5): muda a cada movimento e é de um caixa
 * só. A conferência de um caixa já encerrado nunca fecha o caixa aberto
 * depois, nem quando os dois estão sem movimento. */
export function versaoDaConferencia(cashSessionId: string, movementsCount: number, lastMovementId: string | null): string {
  return `${cashSessionId}:${movementsCount}:${lastMovementId ?? '-'}`;
}

/** Diferença do fechamento: contado − esperado; sem contagem, desconhecida. */
export function diferencaDoFechamento(countedCents: number | null, expectedCashCents: number): number | null {
  return countedCents === null ? null : countedCents - expectedCashCents;
}

/** Troco de um recebimento em dinheiro: entregue − valor. */
export function trocoDe(tenderedCents: number | null, amountCents: number): number | null {
  return tenderedCents === null ? null : tenderedCents - amountCents;
}
