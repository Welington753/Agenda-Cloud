"use client";

// Partes do Balcão que só desenham: as vistas do celular, o cabeçalho do
// carrinho (com "Esvaziar" e a confirmação na linha) e o carrinho vazio.
import clsx from "clsx";
import { Botao } from "@/components/ui/button";

export type Vista = "catalogo" | "carrinho";

/** Catálogo e Carrinho no celular. */
export function SeletorDeVista({ vista, itens, aoTrocar }: { vista: Vista; itens: number; aoTrocar: (v: Vista) => void }) {
  return (
    <div role="group" aria-label="Vista" className="grid w-full grid-cols-2 gap-1 rounded-[var(--radius-control)] bg-paper-muted p-1 lg:hidden">
      {(["catalogo", "carrinho"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={vista === v}
          onClick={() => aoTrocar(v)}
          className={clsx("min-h-11 rounded-md text-sm font-semibold", vista === v ? "bg-card text-[color:var(--color-accent-hover)] shadow-sm" : "text-ink-soft")}
          data-testid={`vista-${v}`}
        >
          {v === "catalogo" ? "Catálogo" : `Carrinho${itens ? ` (${itens})` : ""}`}
        </button>
      ))}
    </div>
  );
}

/** "Carrinho" com a contagem e "Esvaziar" (pergunta antes). Esvaziar não
 * descarta a espera retomada: ela continua guardada. */
export function CabecalhoDoCarrinho({
  itens,
  podeEsvaziar,
  esvaziando,
  aoPerguntar,
  aoEsvaziar,
}: {
  itens: number;
  podeEsvaziar: boolean;
  esvaziando: boolean;
  aoPerguntar: (perguntando: boolean) => void;
  aoEsvaziar: () => void;
}) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-2 border-b border-border px-3.5 py-1.5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
        Carrinho
        {itens > 0 && <span className="rounded-full bg-accent-soft px-2 text-xs leading-5 font-bold text-[color:var(--color-accent-hover)]">{itens}</span>}
      </h2>
      {itens > 0 && podeEsvaziar && (
        <span className="flex items-center gap-1 text-sm">
          {esvaziando ? (
            <>
              <span className="text-ink-soft">Esvaziar?</span>
              <button type="button" className="min-h-11 px-2 font-semibold text-[color:var(--color-danger)] underline" onClick={aoEsvaziar} data-testid="confirmar-esvaziar">
                Sim
              </button>
              <button type="button" className="min-h-11 px-2 font-semibold text-ink-soft underline" onClick={() => aoPerguntar(false)}>
                Não
              </button>
            </>
          ) : (
            <button type="button" className="min-h-11 px-2 font-semibold text-[color:var(--color-accent-hover)] underline" onClick={() => aoPerguntar(true)} data-testid="esvaziar">
              Esvaziar
            </button>
          )}
        </span>
      )}
    </div>
  );
}

export function CarrinhoVazio({ aoIrAoCatalogo }: { aoIrAoCatalogo: () => void }) {
  return (
    <div className="px-5 py-8 text-center text-sm text-ink-soft" data-testid="carrinho-vazio">
      <p>O carrinho está vazio.</p>
      <p>Escolha uma categoria ou busque um produto.</p>
      <Botao type="button" variante="secundaria" className="mt-3 min-h-11 lg:hidden" onClick={aoIrAoCatalogo}>
        Ir ao catálogo
      </Botao>
    </div>
  );
}
