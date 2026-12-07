import type { PainelDoEstabelecimento } from "@/lib/api/dashboard-api";
import { atendimentos, clientes } from "@/lib/conta/inicio";

/** Explica só o que está na tela; o dono lê tudo, como sempre. */
export function ComoCalculamos({ painel }: { painel: PainelDoEstabelecimento }) {
  const agenda = painel.todaySummary !== null;
  const solicitacoes = painel.pendingRequests !== null;
  const financeiro = painel.plan !== null || painel.finance !== null;
  if (!agenda && !solicitacoes && !financeiro) return null;
  return (
    <details className="rounded-[var(--radius-card)] border border-border bg-card p-4 text-sm" data-testid="como-calculamos">
      <summary className="min-h-11 cursor-pointer content-center font-semibold text-ink">
        Como os números são calculados
      </summary>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-ink-soft">
        <li>Datas e horas seguem o fuso do estabelecimento. Um atendimento conta no dia em que começa.</li>
        {agenda && (
          <>
            <li>
              <strong className="text-ink">Clientes</strong> contam pessoas diferentes;{" "}
              <strong className="text-ink">atendimentos</strong> contam cada horário marcado. Uma pessoa com três
              atendimentos é {clientes(1)} e {atendimentos(3)}.
            </li>
            <li>
              <strong className="text-ink">Clientes previstos hoje</strong>: pessoas com atendimento hoje confirmado, em
              andamento ou concluído. Pedidos ainda sem confirmação e cancelados ficam de fora.
            </li>
            <li>
              <strong className="text-ink">Clientes atendidos no período</strong>: pessoas com pelo menos um atendimento
              concluído no período.
            </li>
          </>
        )}
        {solicitacoes && (
          <li>
            <strong className="text-ink">Solicitações aguardando resposta</strong>: pedidos que ainda não começaram e
            esperam sua confirmação, de qualquer data.
          </li>
        )}
        {financeiro && (
          <>
            <li>
              <strong className="text-ink">Recebido em atendimentos</strong>: soma dos recebimentos de atendimentos
              registrados em Recebimentos de atendimentos com data no período. Vendas de produtos não entram aqui: o que
              foi vendido e recebido em vendas fica em Vendas. <strong className="text-ink">Estornado</strong>: soma dos
              estornos feitos no período, mesmo de um recebimento antigo.{" "}
              <strong className="text-ink">Líquido</strong>: recebido menos estornado.
            </li>
            <li>
              <strong className="text-ink">Ticket médio</strong>: soma dos recebimentos do período que não foram
              estornados ÷ quantidade desses atendimentos. Estornar um recebimento de outro período não muda a média
              deste.
            </li>
          </>
        )}
        <li>Todos os totais são contados no servidor sobre o período inteiro, não só sobre o que a tela mostra.</li>
        {financeiro && (
          <li>Valores de reserva não aparecem aqui como dinheiro recebido: só o que foi registrado como recebimento.</li>
        )}
      </ul>
    </details>
  );
}
