"use client";

// Venda confirmada no Balcão ou na venda digitada: o que o servidor devolveu (nunca a prévia da
// tela) e, à parte, "Receber agora" para quem pode receber. Se o recebimento
// falhar, a venda continua gravada e só ele é repetido (aqui ou depois, em
// Vendas › Minhas operações).
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { Botao } from "@/components/ui/button";
import { ReceberVenda } from "@/app/conta/vendas/receber-venda";
import type { RecebimentoDeVenda, Venda } from "@/lib/api/vendas-api";
import { rotaDaVenda } from "@/lib/conta/rotas";
import { formatarMoeda } from "@/lib/format";
import { hojeParaRecebimento, identificadorDaVenda } from "@/lib/vendas/apresentacao";
import { ROTULO_VENDA_DIGITADA, rotuloDoItem } from "@/lib/vendas/venda-digitada";

export function VendaConcluida({
  tenantId,
  venda,
  criada,
  recebimento,
  podeReceber,
  aoReceber,
  aoNovaVenda,
}: {
  tenantId: string;
  venda: Venda;
  criada: boolean;
  recebimento: RecebimentoDeVenda | null;
  podeReceber: boolean;
  aoReceber: (r: RecebimentoDeVenda) => void;
  aoNovaVenda: () => void;
}) {
  return (
    <section aria-labelledby="titulo-venda-concluida" className="space-y-4 p-3.5" data-testid="venda-concluida">
      <h2 id="titulo-venda-concluida" tabIndex={-1} className="flex items-center gap-2 text-base font-semibold text-ink">
        <CheckCircle2 size={18} aria-hidden="true" className="text-[color:var(--color-success)]" />
        {criada ? (venda.kind === "DIGITADA" ? `${ROTULO_VENDA_DIGITADA} registrada` : "Venda registrada") : "Esta venda já estava registrada"}
      </h2>
      {!criada && <p className="text-sm text-ink-soft">O pedido repetido devolveu a venda original; nenhuma venda nova foi criada.</p>}
      <dl className="grid gap-2 text-sm sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
        <div>
          <dt className="text-ink-soft">Valor da venda</dt>
          <dd className="text-lg font-bold text-ink tabular-nums" data-testid="total-confirmado">
            {formatarMoeda(venda.totalCents)}
          </dd>
        </div>
        <div>
          <dt className="text-ink-soft">Cliente</dt>
          <dd className="break-words text-ink">{venda.consumer ? venda.consumer.name : "Sem cliente"}</dd>
        </div>
        <div>
          <dt className="text-ink-soft">Recebimento</dt>
          <dd className="text-ink" data-testid="situacao-recebimento-concluida">
            {recebimento || venda.activePaymentId ? "Recebida" : "A receber"}
          </dd>
        </div>
      </dl>
      <p className="text-sm text-ink-soft">
        Identificador da venda: <span className="font-mono text-ink" data-testid="identificador-da-venda">{identificadorDaVenda(venda.id)}</span>
      </p>
      <ul className="max-h-40 overflow-y-auto text-sm text-ink-soft">
        {venda.items.map((i) => (
          <li key={i.position} className="break-words" data-testid="item-concluido">
            {rotuloDoItem(i)} · {formatarMoeda(i.lineTotalCents)}
          </li>
        ))}
      </ul>

      {recebimento ? (
        <p role="status" className="rounded-[var(--radius-card)] bg-success-soft p-3 text-sm text-ink" data-testid="recebimento-registrado">
          Recebimento de {formatarMoeda(recebimento.amountCents)} registrado.
        </p>
      ) : venda.activePaymentId ? null : podeReceber && venda.status === "ATIVA" ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-ink">Receber agora</h3>
          <ReceberVenda tenantId={tenantId} venda={venda} hoje={hojeParaRecebimento(venda.localDate, venda.localDate, new Date())} aoRegistrar={(p) => aoReceber(p)} />
        </div>
      ) : (
        <p className="text-sm text-ink-soft">O recebimento desta venda fica com quem pode receber.</p>
      )}

      <div className="flex flex-wrap gap-2">
        <Botao type="button" className="min-h-11" onClick={aoNovaVenda} data-testid="nova-venda">
          Nova venda
        </Botao>
        <Link href={rotaDaVenda(venda.id)} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-[color:var(--color-accent-hover)] underline">
          Ver detalhe da venda
        </Link>
      </div>
    </section>
  );
}
