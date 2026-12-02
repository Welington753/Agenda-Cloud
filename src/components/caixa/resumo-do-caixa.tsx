// Peças comuns de Meu caixa e Caixas, no layout do protótipo do PDV
// (docs/plans/pdv-balcao.md, seção 9): os quatro números (recebido bruto,
// estornado, líquido e gaveta), os indicadores (vendido, recebido por forma e
// dinheiro na gaveta) e as movimentações. Só desenha: as contas vêm do
// servidor (cash-math.ts) e as regras de texto de lib/caixa.
import clsx from "clsx";
import type { Caixa, MovimentoDoCaixa, ResumoDoCaixa } from "@/lib/api/caixa-api";
import { ROTULO_DO_MOVIMENTO, detalheDoMovimento, efeitoNaGaveta, linhasDaGaveta, rotuloDaForma } from "@/lib/caixa/caixa";
import { formatarMoeda } from "@/lib/format";

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function quando(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function NumerosDoCaixa({ resumo }: { resumo: ResumoDoCaixa }) {
  const itens = [
    { rotulo: "Recebido bruto", valor: formatarMoeda(resumo.grossCents), nota: plural(resumo.grossCount, "recebimento", "recebimentos"), id: "bruto" },
    {
      rotulo: "Estornado",
      valor: `${resumo.refundedCents ? "− " : ""}${formatarMoeda(resumo.refundedCents)}`,
      nota: plural(resumo.refundedCount, "estorno", "estornos"),
      id: "estornado",
    },
    { rotulo: "Recebido líquido", valor: formatarMoeda(resumo.netCents), nota: "Bruto − estornado", id: "liquido" },
    { rotulo: "Esperado na gaveta", valor: formatarMoeda(resumo.expectedCashCents), nota: "Só dinheiro", id: "gaveta" },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-testid="numeros-do-caixa">
      {itens.map((i) => (
        <div key={i.id} className="min-w-0 rounded-lg border border-border bg-card p-3">
          <dt className="text-xs text-ink-soft">{i.rotulo}</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums text-ink" data-testid={`numero-${i.id}`}>
            {i.valor}
          </dd>
          <dd className="text-xs text-ink-soft">{i.nota}</dd>
        </div>
      ))}
    </dl>
  );
}

export function IndicadoresDoCaixa({ resumo, acoes }: { resumo: ResumoDoCaixa; acoes?: React.ReactNode }) {
  const formas = resumo.byMethod.filter((t) => t.origin === "VENDA");
  const atendimentos = resumo.byMethod.filter((t) => t.origin === "ATENDIMENTO");
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <section className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-4" aria-labelledby="ind-vendido">
        <h2 id="ind-vendido" className="text-sm font-semibold text-ink-soft">
          Vendido
        </h2>
        <p className="text-xl font-semibold tabular-nums text-ink">{formatarMoeda(resumo.sales.totalCents)}</p>
        <p className="text-xs text-ink-soft">Vendas válidas registradas neste caixa</p>
        <ul className="space-y-1 text-sm">
          <Linha rotulo="Vendas válidas" valor={String(resumo.sales.count)} />
          <Linha rotulo="Ticket médio (só vendas)" valor={resumo.sales.averageTicketCents === null ? "—" : formatarMoeda(resumo.sales.averageTicketCents)} testid="ticket-medio" />
          <Linha
            rotulo="A receber"
            valor={`${plural(resumo.sales.receivableCount, "venda", "vendas")} · ${formatarMoeda(resumo.sales.receivableCents)}`}
            apagado={resumo.sales.receivableCount === 0}
          />
        </ul>
      </section>
      <section className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-4" aria-labelledby="ind-recebido">
        <h2 id="ind-recebido" className="text-sm font-semibold text-ink-soft">
          Recebido líquido por forma
        </h2>
        <p className="text-xl font-semibold tabular-nums text-ink">{formatarMoeda(resumo.netCents)}</p>
        <p className="text-xs text-ink-soft">
          Bruto {formatarMoeda(resumo.grossCents)} − estornado {formatarMoeda(resumo.refundedCents)}
        </p>
        <ul className="space-y-1 text-sm" data-testid="recebido-por-forma">
          {formas.length === 0 && <li className="text-ink-soft">Nenhum recebimento de venda.</li>}
          {formas.map((t) => (
            <Linha key={t.method} rotulo={rotuloDaForma(t.method)} valor={formatarMoeda(t.grossCents - t.refundedCents)} />
          ))}
          {atendimentos.length > 0 && (
            <li className="pt-1 text-xs font-semibold text-ink-soft">Atendimentos (fora do vendido e do ticket médio)</li>
          )}
          {atendimentos.map((t) => (
            <Linha key={`at-${t.method}`} rotulo={`Atendimento · ${rotuloDaForma(t.method)}`} valor={formatarMoeda(t.grossCents - t.refundedCents)} />
          ))}
        </ul>
      </section>
      <section className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-4" aria-labelledby="ind-gaveta">
        <h2 id="ind-gaveta" className="text-sm font-semibold text-ink-soft">
          Dinheiro na gaveta
        </h2>
        <p className="text-xl font-semibold tabular-nums text-ink" data-testid="gaveta-esperada">
          {formatarMoeda(resumo.expectedCashCents)}
        </p>
        <p className="text-xs text-ink-soft">Esperado. Pix e cartão não entram aqui.</p>
        <ul className="space-y-1 text-sm">
          {linhasDaGaveta(resumo).map((l) => (
            <Linha
              key={l.rotulo}
              rotulo={`${l.sinal && l.sinal !== "=" ? `${l.sinal} ` : l.sinal === "=" ? "= " : ""}${l.rotulo}`}
              valor={formatarMoeda(l.valor)}
              forte={l.sinal === "="}
              apagado={l.sinal !== "=" && l.sinal !== "" && l.valor === 0}
            />
          ))}
        </ul>
        {acoes}
      </section>
    </div>
  );
}

function Linha({ rotulo, valor, forte, apagado, testid }: { rotulo: string; valor: string; forte?: boolean; apagado?: boolean; testid?: string }) {
  return (
    <li className={clsx("flex items-baseline justify-between gap-3", forte && "border-t border-border pt-1 font-semibold", apagado ? "text-ink-muted" : "text-ink")}>
      <span className="min-w-0">{rotulo}</span>
      <span className="shrink-0 tabular-nums" data-testid={testid}>
        {valor}
      </span>
    </li>
  );
}

export function MovimentosDoCaixa({ caixa }: { caixa: Pick<Caixa, "number" | "movements" | "movementsComplete"> }) {
  return (
    <section className="space-y-2 rounded-lg border border-border bg-card p-4" aria-labelledby={`movs-${caixa.number}`} data-testid="movimentos-do-caixa">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`movs-${caixa.number}`} className="text-base font-semibold text-ink">
          Movimentações do caixa nº {caixa.number}
        </h2>
        <span className="text-xs text-ink-soft">{plural(caixa.movements.length, "registro", "registros")}, mais recentes primeiro</span>
      </div>
      {caixa.movements.length === 0 ? (
        <p className="text-sm text-ink-soft">Nenhuma movimentação ainda.</p>
      ) : (
        <ul className="divide-y divide-border">
          {caixa.movements.map((m) => (
            <LinhaDoMovimento key={m.id} m={m} />
          ))}
        </ul>
      )}
      {!caixa.movementsComplete && <p className="text-xs text-ink-soft">Mostrando as mais recentes. Os totais contam todas.</p>}
    </section>
  );
}

function LinhaDoMovimento({ m }: { m: MovimentoDoCaixa }) {
  const efeito = efeitoNaGaveta(m);
  return (
    <li className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-3 gap-y-0.5 py-2 text-sm" data-testid="movimento">
      <span className="tabular-nums text-ink-soft">{new Date(m.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
      <span className="min-w-0">
        <span className="font-medium text-ink">{ROTULO_DO_MOVIMENTO[m.kind]}</span>
        <span className="text-ink-soft"> · {rotuloDaForma(m.method)}</span>
        <span className="block break-words text-xs text-ink-soft">{detalheDoMovimento(m)}</span>
      </span>
      <span className="text-right tabular-nums">
        <span className="block text-ink">{formatarMoeda(m.amountCents)}</span>
        <span
          className={clsx(
            "block text-xs",
            efeito.tipo === "mais" && "text-[color:var(--color-success)]",
            efeito.tipo === "menos" && "text-[color:var(--color-danger)]",
            efeito.tipo === "fora" && "text-ink-muted",
          )}
        >
          {efeito.tipo === "fora" ? "Fora da gaveta" : `${efeito.tipo === "mais" ? "+" : "−"} ${formatarMoeda(efeito.valor)} na gaveta`}
        </span>
      </span>
    </li>
  );
}
