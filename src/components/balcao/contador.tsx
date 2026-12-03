"use client";

// Quantidade de uma linha do carrinho: − campo + nas unidades inteiras; em
// peso e volume, só o campo (vírgula). O campo nunca é recriado ao mudar o
// valor, então foco e cursor ficam onde estavam.
import { Minus, Plus } from "lucide-react";
import { casasDaUnidade } from "@/lib/estoque/quantidade";
import type { LinhaDoCarrinho } from "@/lib/vendas/carrinho";

export function Contador({
  linha,
  desativado,
  aoSomar,
  aoDigitar,
  idPrefixo,
}: {
  linha: Pick<LinhaDoCarrinho, "productId" | "nome" | "unidade" | "quantidade">;
  desativado: boolean;
  aoSomar: (unidades: number) => void;
  aoDigitar: (texto: string) => void;
  /** Distingue o campo do catálogo (celular) do campo do carrinho. */
  idPrefixo: string;
}) {
  const inteira = casasDaUnidade(linha.unidade) === 0;
  const botao =
    "inline-flex size-11 items-center justify-center text-[color:var(--color-accent-hover)] hover:bg-paper-muted disabled:text-ink-soft focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus lg:size-9";
  return (
    <span role="group" aria-label={`Quantidade de ${linha.nome}`} className="inline-flex items-center overflow-hidden rounded-[var(--radius-control)] border border-border-control bg-card">
      {inteira && (
        <button type="button" className={botao} onClick={() => aoSomar(-1)} disabled={desativado} aria-label={`Diminuir ${linha.nome}`}>
          <Minus size={16} aria-hidden="true" />
        </button>
      )}
      <input
        id={`${idPrefixo}-qtd-${linha.productId}`}
        inputMode={inteira ? "numeric" : "decimal"}
        className={`h-11 bg-transparent text-center font-semibold text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus lg:h-9 ${inteira ? "w-11" : "w-20"}`}
        value={linha.quantidade}
        onChange={(e) => aoDigitar(e.target.value)}
        disabled={desativado}
        aria-label={`Quantidade de ${linha.nome} (${linha.unidade})`}
        data-testid="quantidade-linha"
      />
      {inteira && (
        <button type="button" className={botao} onClick={() => aoSomar(1)} disabled={desativado} aria-label={`Aumentar ${linha.nome}`}>
          <Plus size={16} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
