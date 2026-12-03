"use client";

// Linha compacta do carrinho do Balcão: nome legível (até duas linhas),
// remover, preço unitário (campo só para quem pode alterar o preço, direto ou
// com autorização), quantidade e o total da linha, com a mesma conta da API.
import { forwardRef } from "react";
import clsx from "clsx";
import { X } from "lucide-react";
import { formatarMoeda } from "@/lib/format";
import type { LinhaAvaliada } from "@/lib/vendas/carrinho";
import { Contador } from "./contador";

export const LinhaDoCarrinhoDoBalcao = forwardRef<
  HTMLLIElement,
  {
    linha: LinhaAvaliada;
    desativado: boolean;
    podeAlterarPreco: boolean;
    precoComAutorizacao: boolean;
    aoSomar: (unidades: number) => void;
    aoMudar: (m: { quantidade?: string; preco?: string }) => void;
    aoRemover: () => void;
  }
>(function LinhaDoCarrinhoDoBalcao({ linha, desativado, podeAlterarPreco, precoComAutorizacao, aoSomar, aoMudar, aoRemover }, ref) {
  const problema = linha.aviso ?? linha.erro;
  return (
    <li
      ref={ref}
      className={clsx("grid grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-x-2 gap-y-1.5 border-b border-border px-3 py-2.5 last:border-b-0", problema && "bg-danger-soft/40")}
      data-testid="linha-venda"
    >
      <p className="line-clamp-2 font-semibold break-words text-ink">{linha.nome}</p>
      <span className="pt-px text-right font-bold text-ink tabular-nums" data-testid="total-linha">
        {linha.totalCentavos === null ? "—" : formatarMoeda(linha.totalCentavos)}
      </span>
      <button
        type="button"
        onClick={aoRemover}
        disabled={desativado}
        aria-label={`Remover ${linha.nome}`}
        className="-mt-1.5 -mr-1.5 inline-flex size-11 items-center justify-center rounded-[var(--radius-control)] text-ink-soft hover:bg-paper-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus lg:size-9"
      >
        <X size={16} aria-hidden="true" />
      </button>
      <div className="col-span-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
          {podeAlterarPreco ? (
            <>
              <input
                inputMode="decimal"
                aria-label={`Preço unitário de ${linha.nome} (R$)`}
                className={clsx(
                  "h-11 w-24 rounded-[var(--radius-control)] border bg-card px-2 text-right text-sm text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-focus lg:h-9",
                  linha.precoCentavos === null ? "border-[color:var(--color-danger)]" : "border-border-control",
                )}
                value={linha.preco}
                placeholder="0,00"
                disabled={desativado}
                onChange={(e) => aoMudar({ preco: e.target.value })}
                data-testid="preco-linha"
              />
              <span>/ {linha.unidade}</span>
            </>
          ) : linha.sugeridoCentavos === null ? (
            <span>Sem preço sugerido</span>
          ) : (
            <span className="tabular-nums">
              {formatarMoeda(linha.sugeridoCentavos)} / {linha.unidade}
            </span>
          )}
        </span>
        <Contador linha={linha} desativado={desativado} aoSomar={aoSomar} aoDigitar={(t) => aoMudar({ quantidade: t })} idPrefixo="car" />
      </div>
      {linha.precoAlterado && linha.sugeridoCentavos !== null && (
        <p className="col-span-3 text-[11px] text-ink-soft">
          Diferente do sugerido ({formatarMoeda(linha.sugeridoCentavos)}){precoComAutorizacao ? " · pede autorização" : ""}
        </p>
      )}
      {problema && (
        <p role="alert" className="col-span-3 text-xs font-medium text-[color:var(--color-danger)]" data-testid="aviso-linha">
          {problema}
        </p>
      )}
    </li>
  );
});
