"use client";

// Lista "A receber": busca, vendas e o recebimento na própria linha, pelo
// formulário de sempre (receber-venda.tsx: uma chave por formulário, caixa,
// troco e "Enviar de novo" sem duplicar).
//
// Com um recebimento aberto, a busca e a lista ficam paradas: nada desmonta o
// formulário enquanto a resposta é desconhecida. Ao fechar ou receber, a lista
// é lida de novo, porque outra pessoa pode ter recebido a mesma venda.
import { useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge-base";
import { Botao } from "@/components/ui/button";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CLASSE_CAMPO } from "@/components/estoque/comum";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import { caminhoAReceber, ehListaAReceber, type VendaAReceber } from "@/lib/api/a-receber-api";
import { apiRequest } from "@/lib/api/http-client";
import { dataCurta } from "@/lib/conta/inicio";
import { rotaDaVenda } from "@/lib/conta/rotas";
import { formatarMoeda } from "@/lib/format";
import { hojeParaRecebimento, identificadorDaVenda } from "@/lib/vendas/apresentacao";
import { ROTULO_VENDA_DIGITADA, rotuloDoItem } from "@/lib/vendas/venda-digitada";
import { ReceberVenda } from "../vendas/receber-venda";

const MENSAGEM_DE_LEITURA = {
  sessao: "Sua sessão precisa ser verificada novamente. Entre de novo.",
  permissao: "Sua conta não pode receber vendas neste estabelecimento.",
  ausente: "Estabelecimento não encontrado.",
  rede: "Não foi possível conectar ao servidor. Tente novamente.",
  servidor: "Não foi possível carregar as vendas a receber.",
} as const;
const LINK = "inline-flex min-h-11 items-center px-1 text-sm font-semibold text-[color:var(--color-accent-hover)] underline";

interface Continuacao {
  itens: VendaAReceber[];
  cursor: string | null;
  carregando: boolean;
  falhou: boolean;
}

export function ListaAReceber({ tenantId, aoReceber }: { tenantId: string; aoReceber: () => void }) {
  const [busca, setBusca] = useState("");
  const [consulta, setConsulta] = useState("");
  const [recebendo, setRecebendo] = useState<string | null>(null);
  const [recebida, setRecebida] = useState<{ id: string; mensagem: string } | null>(null);
  const [mais, setMais] = useState<Continuacao | null>(null);
  const parada = recebendo !== null;
  useEffect(() => {
    if (parada) return;
    const espera = setTimeout(() => setConsulta(busca.trim()), 350);
    return () => clearTimeout(espera);
  }, [busca, parada]);
  const { estado, recarregar, anterior } = useLeituraPlataforma(caminhoAReceber(tenantId, { q: consulta }), ehListaAReceber);
  const dados = estado.status === "pronto" ? estado.dados : anterior;
  // Nova leitura da primeira página: a continuação anterior não vale mais.
  useEffect(() => setMais(null), [dados]);

  // A recebida sai na hora; a releitura confirma.
  const relendo = estado.status !== "pronto";
  const vendas = [...(dados?.sales ?? []), ...(mais?.itens ?? [])].filter((v) => !(relendo && v.id === recebida?.id));
  const proximo = mais ? mais.cursor : (dados?.nextCursor ?? null);

  async function carregarMais() {
    if (!proximo || mais?.carregando) return;
    const pedido: Continuacao = { itens: mais?.itens ?? [], cursor: proximo, carregando: true, falhou: false };
    setMais(pedido);
    const r = await apiRequest<unknown>(caminhoAReceber(tenantId, { q: consulta, cursor: proximo }));
    const pagina = r.kind === "success" && ehListaAReceber(r.data) ? r.data : null;
    // Só vale se a lista ainda é a mesma (outra leitura zera a continuação).
    setMais((m) => {
      if (m !== pedido) return m;
      return pagina
        ? { itens: [...pedido.itens, ...pagina.sales], cursor: pagina.nextCursor, carregando: false, falhou: false }
        : { ...pedido, carregando: false, falhou: true };
    });
  }

  function fechar() {
    setRecebendo(null);
    recarregar();
  }

  return (
    <section className="space-y-4" aria-label="Vendas a receber" data-testid="a-receber">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-64 text-sm font-medium text-ink">
          Buscar pelo nome do cliente ou pelo identificador da venda
          <input
            type="search"
            className={`mt-1 min-h-11 ${CLASSE_CAMPO}`}
            value={busca}
            maxLength={80}
            autoComplete="off"
            disabled={parada}
            onChange={(e) => setBusca(e.target.value)}
            data-testid="busca-a-receber"
          />
        </label>
        <Botao type="button" variante="secundaria" className="min-h-11" onClick={recarregar} disabled={parada}>
          <RefreshCw size={16} aria-hidden="true" />
          Atualizar
        </Botao>
      </div>

      {recebida && (
        <p role="status" className="rounded-[var(--radius-card)] bg-success-soft p-3 text-sm text-ink" data-testid="venda-recebida">
          {recebida.mensagem}{" "}
          <Link href={rotaDaVenda(recebida.id)} className={LINK} data-testid="ver-recebimento">
            Ver o recebimento
          </Link>
        </p>
      )}

      {!dados && estado.status === "carregando" && <Skeleton className="h-32 w-full" />}
      {!dados && estado.status === "erro" && (
        <Cartao>
          <CartaoCorpo className="space-y-3">
            <p role="alert" className="text-sm text-ink" data-testid="erro-a-receber">
              {MENSAGEM_DE_LEITURA[estado.motivo]}
            </p>
            <Botao type="button" className="min-h-11" onClick={recarregar}>
              Tentar novamente
            </Botao>
          </CartaoCorpo>
        </Cartao>
      )}

      {dados && vendas.length === 0 && (
        <p className="rounded-[var(--radius-card)] border border-border bg-card p-4 text-sm text-ink-soft" data-testid="nada-a-receber">
          {consulta ? "Nenhuma venda a receber com essa busca." : "Nenhuma venda a receber."}
        </p>
      )}
      {vendas.length > 0 && (
        <ul className="space-y-2" data-testid="lista-a-receber">
          {vendas.map((v) => (
            <li key={v.id} className="space-y-3 rounded-[var(--radius-card)] border border-border bg-card p-4" data-testid="venda-a-receber">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-0.5 text-sm">
                  <p className="font-semibold break-words text-ink">
                    <span className="tabular-nums">{formatarMoeda(v.totalCents)}</span> · {v.consumer ? v.consumer.name : "Sem cliente"}
                    {v.kind === "DIGITADA" && (
                      <span className="ml-2 inline-block align-middle">
                        <Badge cor="neutro">{ROTULO_VENDA_DIGITADA}</Badge>
                      </span>
                    )}
                  </p>
                  <ul className="text-ink-soft" data-testid="itens-a-receber">
                    {v.items.map((i, n) => (
                      <li key={n} className="break-words">
                        {rotuloDoItem({ ...i, kind: v.kind })}
                        {v.kind === "PRODUTOS" && <span className="tabular-nums"> · {formatarMoeda(i.unitPriceCents)} / {i.unit}</span>}
                      </li>
                    ))}
                  </ul>
                  <p className="text-ink-soft">
                    {dataCurta(v.localDate)}, {new Date(v.recordedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · registrada por {v.recordedBy.name}
                  </p>
                  <p className="text-ink-soft">
                    Identificador da venda: <span className="font-mono text-ink" data-testid="identificador-da-venda">{identificadorDaVenda(v.id)}</span>
                  </p>
                </div>
                {recebendo !== v.id && (
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Link href={rotaDaVenda(v.id)} className={LINK} data-testid="detalhe-a-receber">
                      Ver detalhe
                    </Link>
                    <Botao type="button" className="min-h-11" disabled={parada} onClick={() => { setRecebida(null); setRecebendo(v.id); }} data-testid="receber-da-lista">
                      Receber
                    </Botao>
                  </div>
                )}
              </div>
              {recebendo === v.id && (
                <ReceberVenda
                  tenantId={tenantId}
                  venda={v}
                  hoje={hojeParaRecebimento(v.localDate, null, new Date())}
                  aoRegistrar={(p, criado) => {
                    setRecebida({ id: v.id, mensagem: criado ? `Recebimento de ${formatarMoeda(p.amountCents)} registrado.` : "Este recebimento já estava registrado." });
                    fechar();
                    aoReceber();
                  }}
                  aoCancelar={() => {
                    fechar();
                    aoReceber();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {dados && proximo && (
        <div className="space-y-2">
          {mais?.falhou && (
            <p role="alert" className="text-sm text-ink">
              Não foi possível carregar mais vendas.
            </p>
          )}
          <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => void carregarMais()} disabled={parada || mais?.carregando} aria-busy={mais?.carregando}>
            {mais?.carregando ? "Carregando..." : "Ver mais vendas"}
          </Botao>
        </div>
      )}
    </section>
  );
}
