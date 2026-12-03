"use client";

// Rodapé do carrinho do Balcão, sempre à vista no computador: cliente, total
// (ou subtotal parcial quando falta preço), autorização pontual do preço
// quando exigida, a recusa ou o resultado desconhecido da última tentativa e
// a confirmação. E o resumo do carrinho no celular, acima da barra de áreas.
import type { ReactNode } from "react";
import clsx from "clsx";
import { ShoppingCart } from "lucide-react";
import { AutorizacaoPontual, type EscolhaDeAutorizacao } from "@/components/conta/autorizacao-pontual";
import { Botao } from "@/components/ui/button";
import type { CorpoDaVenda } from "@/lib/api/vendas-api";
import { textoDoResumo, type ResumoDoTotal } from "@/lib/balcao/carrinho";
import { mensagemDaAutorizacao } from "@/lib/conta/autorizacao";
import { formatarMoeda } from "@/lib/format";
import { mensagemDaRecusa } from "@/lib/vendas/apresentacao";
import type { LinhaAvaliada } from "@/lib/vendas/carrinho";
import { mensagemDaEspera } from "@/lib/vendas/espera";
import type { EstadoDoEnvio } from "@/lib/vendas/envio";

/** O que a pessoa que autoriza vê: valor, o registro e quem executa. */
export function detalhesDaAutorizacao(totalCentavos: number | null, alteradas: readonly LinhaAvaliada[], executor: string) {
  const preco = (c: number | null) => (c === null ? "—" : formatarMoeda(c));
  return [
    { rotulo: "Valor", valor: preco(totalCentavos) },
    {
      rotulo: "Registro",
      valor: `Nova venda: ${alteradas
        .map((l) => `${l.nome} a ${preco(l.precoCentavos)} (${l.sugeridoCentavos === null ? "sem preço sugerido" : `sugerido ${formatarMoeda(l.sugeridoCentavos)}`})`)
        .join("; ")}`,
    },
    { rotulo: "Quem executa", valor: executor || "Você" },
  ];
}

export function FechamentoDoBalcao({
  tenantId,
  cliente,
  total,
  problemaDoCliente,
  problema,
  autorizacao,
  precisaAutorizacao,
  envio,
  podeConfirmar,
  aoConfirmar,
  aoAbrirVersaoAtual = null,
}: {
  tenantId: string;
  cliente: ReactNode;
  total: ResumoDoTotal;
  problemaDoCliente: string | null;
  problema: string | null;
  autorizacao: { detalhes: { rotulo: string; valor: string }[]; escolha: EscolhaDeAutorizacao; aoMudar: (e: EscolhaDeAutorizacao) => void } | null;
  precisaAutorizacao: boolean;
  envio: EstadoDoEnvio<CorpoDaVenda>;
  podeConfirmar: boolean;
  aoConfirmar: () => void;
  /** A espera retomada mudou em outra tela (409): abre a versão atual. */
  aoAbrirVersaoAtual?: (() => void) | null;
}) {
  const valor = formatarMoeda(total.valorCentavos);
  const texto =
    envio.fase === "enviando"
      ? "Registrando..."
      : envio.fase === "incerto"
        ? "Enviar de novo"
        : precisaAutorizacao
          ? `Autorizar e confirmar · ${valor}`
          : problema || total.itens === 0
            ? "Confirmar venda"
            : `Confirmar venda · ${valor}`;
  return (
    <div role="group" aria-label="Confirmação" className="space-y-2.5 rounded-b-[var(--radius-card)] border-t border-border bg-paper-muted/50 px-3.5 py-3">
      {cliente}
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className={clsx("text-sm font-bold", total.parcial ? "text-[color:var(--color-warning)]" : "text-ink")} data-testid="rotulo-total">
            {total.parcial ? "Subtotal parcial" : "Total"}
          </p>
          <p className="text-xs text-ink-soft">{textoDoResumo(total)}</p>
        </div>
        <p className={clsx("font-extrabold tabular-nums", total.parcial ? "text-xl text-ink-soft" : "text-2xl text-ink")} data-testid="total-previa">
          {valor}
        </p>
      </div>
      {problemaDoCliente && (
        <p className="text-sm font-medium text-ink" data-testid="cliente-pendente">
          {problemaDoCliente}
        </p>
      )}
      {problema && <p className="text-sm text-ink">{problema}</p>}
      {autorizacao && (
        <AutorizacaoPontual
          tenantId={tenantId}
          acao="VENDAS_ALTERAR_PRECO"
          detalhes={autorizacao.detalhes}
          escolha={autorizacao.escolha}
          aoMudar={autorizacao.aoMudar}
          desabilitado={envio.fase === "enviando"}
        />
      )}
      {envio.fase === "recusado" && (
        <p role="alert" className="text-sm text-ink" data-testid="erro-venda">
          {mensagemDaEspera(envio.resultado, "confirmar") ??
            (precisaAutorizacao ? mensagemDaAutorizacao(envio.resultado) : mensagemDaRecusa(envio.resultado))}{" "}
          Nada foi gravado.
          {aoAbrirVersaoAtual && (
            <button type="button" className="ml-1 min-h-11 font-semibold text-[color:var(--color-accent-hover)] underline" onClick={aoAbrirVersaoAtual} data-testid="abrir-versao-atual-venda">
              Abrir a versão atual
            </button>
          )}
        </p>
      )}
      {envio.fase === "incerto" && (
        <p role="alert" className="text-sm text-ink" data-testid="venda-incerta">
          Não foi possível confirmar com o servidor. A venda pode ter sido gravada. “Enviar de novo” repete exatamente o mesmo pedido: se ele já foi
          gravado, o servidor devolve a mesma venda, sem criar outra.
        </p>
      )}
      <Botao type="button" className="min-h-12 w-full" onClick={aoConfirmar} disabled={!podeConfirmar} aria-busy={envio.fase === "enviando"} data-testid="confirmar-venda">
        {texto}
      </Botao>
      <p className="text-xs text-ink-soft">Confirmar registra a venda e baixa o estoque. O recebimento é registrado depois, à parte.</p>
    </div>
  );
}

/** Resumo do carrinho no celular, logo acima da barra de áreas: abre a vista
 * Carrinho. */
export function ResumoMovel({ total, distancia, aoAbrir }: { total: ResumoDoTotal; distancia: number; aoAbrir: () => void }) {
  return (
    <button
      type="button"
      onClick={aoAbrir}
      style={{ bottom: distancia }}
      className="fixed inset-x-0 z-30 mx-3 mb-2 flex min-h-14 items-center justify-between gap-3 rounded-[var(--radius-card)] bg-[color:var(--color-accent)] px-4 py-2 text-left text-[color:var(--color-on-accent)] shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus lg:hidden"
      data-testid="resumo-do-carrinho"
    >
      <span className="min-w-0">
        <span className="block text-xs">{textoDoResumo(total)}</span>
        <span className="block text-lg font-bold tabular-nums">
          {total.parcial && <small className="mr-1 text-xs font-normal">Subtotal parcial</small>}
          {formatarMoeda(total.valorCentavos)}
        </span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold">
        <ShoppingCart size={18} aria-hidden="true" />
        Ver carrinho
      </span>
    </button>
  );
}
