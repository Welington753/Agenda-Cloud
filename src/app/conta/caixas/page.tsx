"use client";

// Caixas (`/conta/caixas`, só o dono; docs/plans/permissoes-individuais.md,
// seções 4.4 e 4.6, no layout do protótipo do PDV, docs/plans/pdv-balcao.md,
// seção 9): abertos e fechados, com filtros de pessoa, período e situação; o
// detalhe com a fotografia do fechamento (nunca recalculada) e as
// movimentações; e o encerramento de um caixa aberto, com o valor contado ou
// sem conferência.
//
// Nenhuma permissão concede esta tela. Para quem não é dono, o servidor
// responde 404 também por endereço direto; a tela mostra "não encontrado".
import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { useRealAuth } from "@/lib/auth/real-auth-context";
import { PaginaConta } from "@/components/conta/pagina-conta";
import { Botao } from "@/components/ui/button";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { CLASSE_CAMPO } from "@/components/estoque/comum";
import { MovimentosDoCaixa, NumerosDoCaixa, quando } from "@/components/caixa/resumo-do-caixa";
import { PainelDeFechamento } from "@/components/caixa/painel-de-fechamento";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import {
  caminhoDoCaixa,
  caminhoEncerrarCaixa,
  caminhoListaDeCaixas,
  ehDetalheDoCaixa,
  ehListaDeCaixas,
  type Caixa,
  type ItemDaListaDeCaixas,
} from "@/lib/api/caixa-api";
import { rotuloDaForma, textoDaDiferenca, tomDaDiferenca } from "@/lib/caixa/caixa";
import { formatarMoeda } from "@/lib/format";
import { useAreas } from "@/lib/conta/use-areas";

type Situacao = "ALL" | "OPEN" | "CLOSED";

function lerSelecionado(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("caixa");
}

export default function CaixasPage() {
  const { estado: sessao } = useRealAuth();
  const tem = useAreas();
  const tenantId = sessao.status === "autenticado" ? sessao.tenantIdAtivo : null;
  const [pessoa, setPessoa] = useState("");
  const [situacao, setSituacao] = useState<Situacao>("ALL");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const { notificar } = useToast();

  useEffect(() => setSelecionado(lerSelecionado()), []);

  const escolher = useCallback((id: string | null) => {
    setSelecionado(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("caixa", id);
    else url.searchParams.delete("caixa");
    window.history.replaceState(null, "", url.toString());
  }, []);

  const periodoInvalido = !!de && !!ate && de > ate;
  const caminho =
    tenantId && !periodoInvalido
      ? `${caminhoListaDeCaixas(tenantId, { status: situacao, membershipId: pessoa || null, from: de || null, to: ate || null })}`
      : null;
  const { estado, anterior, recarregar } = useLeituraPlataforma(caminho, ehListaDeCaixas);

  if (!tenantId) return null;
  if (!tem("CAIXAS_VER")) {
    return (
      <PaginaConta titulo="Caixas">
        <NaoEncontrado />
      </PaginaConta>
    );
  }
  const lista = estado.status === "pronto" ? estado.dados : anterior;

  return (
    <PaginaConta titulo="Caixas" descricao="Os caixas da equipe, abertos e fechados, com a conferência e as movimentações de cada um.">
      <Cartao>
        <CartaoCorpo className="space-y-2">
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="min-w-0 text-sm font-medium text-ink">
              Pessoa
              <select className={`mt-1 min-h-11 ${CLASSE_CAMPO}`} value={pessoa} onChange={(e) => setPessoa(e.target.value)} data-testid="filtro-pessoa">
                <option value="">Todas</option>
                {lista?.operators.map((o) => (
                  <option key={o.membershipId} value={o.membershipId}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-sm font-medium text-ink">
              Situação
              <select className={`mt-1 min-h-11 ${CLASSE_CAMPO}`} value={situacao} onChange={(e) => setSituacao(e.target.value as Situacao)} data-testid="filtro-situacao">
                <option value="ALL">Abertos e fechados</option>
                <option value="OPEN">Abertos</option>
                <option value="CLOSED">Fechados</option>
              </select>
            </label>
            <label className="min-w-0 text-sm font-medium text-ink">
              Aberto de
              <input type="date" className={`mt-1 min-h-11 ${CLASSE_CAMPO}`} value={de} onChange={(e) => setDe(e.target.value)} />
            </label>
            <label className="min-w-0 text-sm font-medium text-ink">
              até
              <input type="date" className={`mt-1 min-h-11 ${CLASSE_CAMPO}`} value={ate} onChange={(e) => setAte(e.target.value)} />
            </label>
          </div>
          {periodoInvalido && (
            <p role="alert" className="text-sm text-ink">
              O fim do período não pode ser antes do início.
            </p>
          )}
          <p className="text-xs text-ink-soft">
            Só o dono vê esta tela. Cada caixa tem saldo e movimentos próprios.
            {lista && !lista.cashControl && " O controle de caixa está desativado: os caixas abaixo são o histórico."}
          </p>
        </CartaoCorpo>
      </Cartao>

      {!lista && estado.status === "carregando" && <p className="text-sm text-ink-soft">Carregando os caixas...</p>}
      {!lista && estado.status === "erro" && (
        <p role="alert" className="text-sm text-ink">
          Não foi possível carregar os caixas.
        </p>
      )}
      {lista && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className={clsx("min-w-0 space-y-2", selecionado && "hidden lg:block")}>
            {lista.sessions.length === 0 ? (
              <p className="rounded-lg border border-border bg-card p-4 text-sm text-ink-soft">Nenhum caixa com esses filtros.</p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border bg-card" aria-label="Caixas" data-testid="lista-de-caixas">
                {lista.sessions.map((c) => (
                  <ItemDoCaixa key={c.id} c={c} atual={selecionado === c.id} aoEscolher={() => escolher(c.id)} />
                ))}
              </ul>
            )}
            {!lista.complete && <p className="text-xs text-ink-soft">Mostrando os mais recentes. Use os filtros para ver os anteriores.</p>}
          </div>
          <div className={clsx("min-w-0", !selecionado && "hidden lg:block")}>
            {selecionado ? (
              <DetalheDoCaixa
                key={`${selecionado}-${versao}`}
                tenantId={tenantId}
                id={selecionado}
                aoVoltar={() => escolher(null)}
                aoEncerrar={(mensagem) => {
                  notificar(mensagem, "sucesso");
                  setVersao((v) => v + 1);
                  recarregar();
                }}
              />
            ) : (
              <p className="rounded-lg border border-border bg-card p-4 text-sm text-ink-soft">Escolha um caixa para ver a conferência e as movimentações.</p>
            )}
          </div>
        </div>
      )}
    </PaginaConta>
  );
}

function NaoEncontrado() {
  return (
    <Cartao>
      <CartaoCorpo>
        <h2 className="text-base font-semibold text-ink">Caixa não encontrado</h2>
        <p className="text-sm text-ink-soft" data-testid="caixas-nao-encontrado">
          Caixas fechados e caixas de outras pessoas só aparecem para o dono do estabelecimento.
        </p>
      </CartaoCorpo>
    </Cartao>
  );
}

function ItemDoCaixa({ c, atual, aoEscolher }: { c: ItemDaListaDeCaixas; atual: boolean; aoEscolher: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={aoEscolher}
        aria-current={atual ? "true" : undefined}
        className={clsx("grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 p-3 text-left text-sm hover:bg-paper-muted", atual && "bg-paper-muted")}
        data-testid="item-caixa"
      >
        <span className="min-w-0 break-words">
          <strong className="text-ink">Caixa nº {c.number}</strong> · {c.operator.name}
        </span>
        <span className="tabular-nums text-ink">{formatarMoeda(c.netCents)}</span>
        <span className="text-xs text-ink-soft">
          {c.status === "ABERTO" ? `Aberto desde ${quando(c.openedAt)}` : `Fechado ${c.closedAt ? quando(c.closedAt) : ""} · ${textoDaDiferenca(c.differenceCents)}`}
        </span>
        <span className="text-right text-xs text-ink-soft">líquido</span>
      </button>
    </li>
  );
}

function DetalheDoCaixa({ tenantId, id, aoVoltar, aoEncerrar }: { tenantId: string; id: string; aoVoltar: () => void; aoEncerrar: (mensagem: string) => void }) {
  const { estado, recarregar, anterior } = useLeituraPlataforma(caminhoDoCaixa(tenantId, id), ehDetalheDoCaixa);
  const [encerrando, setEncerrando] = useState(false);
  const caixa = estado.status === "pronto" ? estado.dados.session : anterior?.session;

  const voltar = (
    <Botao type="button" variante="secundaria" tamanho="sm" className="min-h-11 lg:hidden" onClick={aoVoltar}>
      Voltar aos caixas
    </Botao>
  );
  if (!caixa && estado.status === "carregando") return <p className="text-sm text-ink-soft">Carregando o caixa...</p>;
  if (!caixa) {
    return (
      <div className="space-y-2">
        {voltar}
        {estado.status === "erro" && estado.motivo === "ausente" ? (
          <NaoEncontrado />
        ) : (
          <p role="alert" className="text-sm text-ink">
            Não foi possível carregar o caixa.
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4" data-testid="detalhe-do-caixa">
      {voltar}
      <Fotografia caixa={caixa} />
      {caixa.status === "ABERTO" && !encerrando && (
        <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setEncerrando(true)} data-testid="encerrar-caixa-da-pessoa">
          Encerrar este caixa
        </Botao>
      )}
      {caixa.status === "ABERTO" && encerrando && caixa.version && (
        <PainelDeFechamento
          caminho={caminhoEncerrarCaixa(tenantId, caixa.id)}
          numero={caixa.number}
          resumo={caixa.summary}
          versao={caixa.version}
          operador={caixa.operator.name}
          donoEncerrando
          aviso="Encerrar fecha o caixa desta pessoa com a conferência acima. Sem conferência, a diferença fica desconhecida."
          aoConcluir={(m) => {
            setEncerrando(false);
            aoEncerrar(m);
          }}
          aoDesatualizar={recarregar}
          aoCancelar={() => setEncerrando(false)}
        />
      )}
      <MovimentosDoCaixa caixa={caixa} />
    </div>
  );
}

function Fotografia({ caixa }: { caixa: Caixa }) {
  const r = caixa.summary;
  const formas = r.byMethod.map((t) => `${t.origin === "ATENDIMENTO" ? "Atendimento · " : ""}${rotuloDaForma(t.method)} ${formatarMoeda(t.grossCents - t.refundedCents)}`).join(" · ");
  const aberto = caixa.status === "ABERTO";
  const tom = tomDaDiferenca(caixa.differenceCents);
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-labelledby="t-cx">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="t-cx" className="text-base font-semibold text-ink">
          Caixa nº {caixa.number} · {caixa.operator.name}
        </h2>
        <span className="rounded-full border border-border px-2 py-0.5 text-xs text-ink-soft" data-testid="situacao-do-caixa">
          {aberto ? "Aberto" : "Fechado"}
        </span>
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-soft">Abertura</dt>
        <dd className="text-ink">{quando(caixa.openedAt)}</dd>
        <dt className="text-ink-soft">Fechamento</dt>
        <dd className="text-ink">
          {aberto ? "Em andamento: valores até agora" : `${caixa.closedAt ? quando(caixa.closedAt) : ""}${caixa.closedBy ? ` por ${caixa.closedBy.name}` : ""}`}
        </dd>
        <dt className="text-ink-soft">Valor inicial</dt>
        <dd className="tabular-nums text-ink">{formatarMoeda(caixa.openingCents)}</dd>
        <dt className="text-ink-soft">Vendido</dt>
        <dd className="tabular-nums text-ink">
          {formatarMoeda(r.sales.totalCents)} em {r.sales.count} {r.sales.count === 1 ? "venda" : "vendas"}
        </dd>
        <dt className="text-ink-soft">Ticket médio</dt>
        <dd className="tabular-nums text-ink">{r.sales.averageTicketCents === null ? "—" : formatarMoeda(r.sales.averageTicketCents)}</dd>
        <dt className="text-ink-soft">Líquido por forma</dt>
        <dd className="break-words text-ink">{formas || "Nada recebido"}</dd>
        <dt className="text-ink-soft">Entradas / sangrias</dt>
        <dd className="tabular-nums text-ink">
          {formatarMoeda(r.entriesCents)} / {formatarMoeda(r.withdrawalsCents)}
        </dd>
        {r.sales.receivableCount > 0 && (
          <>
            <dt className="text-ink-soft">A receber</dt>
            <dd className="tabular-nums text-ink">
              {r.sales.receivableCount} {r.sales.receivableCount === 1 ? "venda" : "vendas"} · {formatarMoeda(r.sales.receivableCents)}
            </dd>
          </>
        )}
      </dl>
      <NumerosDoCaixa resumo={r} />
      {!aberto && (
        <dl className="grid gap-x-4 gap-y-1 rounded-lg border border-border p-3 text-sm sm:grid-cols-[auto_1fr]" data-testid="fotografia-do-fechamento">
          <dt className="text-ink-soft">Esperado na gaveta</dt>
          <dd className="tabular-nums text-ink">{formatarMoeda(r.expectedCashCents)}</dd>
          <dt className="text-ink-soft">Contado</dt>
          <dd className="tabular-nums text-ink">{caixa.closedWithoutCount ? "Sem conferência" : caixa.countedCents === null ? "—" : formatarMoeda(caixa.countedCents)}</dd>
          <dt className="text-ink-soft">Diferença</dt>
          <dd
            className={clsx(
              "font-semibold tabular-nums",
              tom === "falta" && "text-[color:var(--color-danger)]",
              tom === "sobra" && "text-[color:var(--color-success)]",
            )}
            data-testid="diferenca-do-fechamento"
          >
            {textoDaDiferenca(caixa.differenceCents)}
          </dd>
          {caixa.closingNote && (
            <>
              <dt className="text-ink-soft">Observação</dt>
              <dd className="break-words text-ink">{caixa.closingNote}</dd>
            </>
          )}
        </dl>
      )}
    </section>
  );
}
