"use client";

// Conferência e fechamento do caixa, no formato do protótipo do PDV
// (docs/plans/pdv-balcao.md, seção 9). Serve ao fechamento do próprio caixa e
// ao encerramento pelo dono (com contagem ou sem conferência). Uma chave de
// pedido por painel: sem resposta, "Enviar de novo" repete a MESMA chave e o
// MESMO corpo; o servidor não fecha o caixa duas vezes (lib/vendas/envio.ts).
import { useRef, useState, type FormEvent } from "react";
import clsx from "clsx";
import { Botao } from "@/components/ui/button";
import { CLASSE_CAMPO } from "@/components/estoque/comum";
import { acaoAdministrativa, novaChaveDeFormulario } from "@/lib/administracao/api-contas";
import { ehFechamento, type CorpoDoFechamento, type ResumoDoCaixa } from "@/lib/api/caixa-api";
import { mensagemDoCaixa, rotuloDaForma, textoDaDiferenca, tomDaDiferenca, valorDoCampo } from "@/lib/caixa/caixa";
import { concluirEnvio, formularioTravado, iniciarEnvio, novoEnvio, type EstadoDoEnvio } from "@/lib/vendas/envio";
import { formatarMoeda } from "@/lib/format";
import { NumerosDoCaixa } from "./resumo-do-caixa";

export function PainelDeFechamento({
  caminho,
  numero,
  resumo,
  versao,
  operador,
  donoEncerrando,
  aviso,
  aoConcluir,
  aoDesatualizar,
  aoCancelar,
}: {
  caminho: string;
  numero: number;
  resumo: ResumoDoCaixa;
  /** Versão da conferência que a pessoa está vendo (seção 4.5). */
  versao: string;
  operador: string;
  /** O dono encerrando: pode encerrar sem conferência (diferença desconhecida). */
  donoEncerrando: boolean;
  aviso: string;
  aoConcluir: (mensagem: string) => void;
  /** Houve movimento depois da conferência: a tela relê os valores. */
  aoDesatualizar: () => void;
  aoCancelar: () => void;
}) {
  const [contadoTexto, setContadoTexto] = useState("");
  const [observacao, setObservacao] = useState("");
  const [semConferencia, setSemConferencia] = useState(false);
  const [envio, setEnvio] = useState<EstadoDoEnvio<CorpoDoFechamento>>(() => novoEnvio(novaChaveDeFormulario()));
  const emVoo = useRef(false);
  const travado = formularioTravado(envio);
  const contado = contadoTexto.trim() ? valorDoCampo(contadoTexto, null) : null;
  const centavos = contado?.ok ? contado.centavos : null;
  const diferenca = semConferencia ? null : centavos === null ? undefined : centavos - resumo.expectedCashCents;
  const pronto = semConferencia || centavos !== null;

  async function enviar(evento?: FormEvent) {
    evento?.preventDefault();
    if (emVoo.current) return;
    const inicio = iniciarEnvio(envio, (chave) =>
      !pronto
        ? null
        : {
            requestKey: chave,
            expectedVersion: versao,
            countedCents: semConferencia ? null : centavos,
            ...(semConferencia ? { withoutCount: true } : {}),
            ...(observacao.trim() ? { note: observacao.trim() } : {}),
          },
    );
    if (!inicio) return;
    emVoo.current = true;
    setEnvio(inicio.estado);
    const r = await acaoAdministrativa(caminho, "POST", inicio.corpo);
    emVoo.current = false;
    if (r.tipo === "ok" && ehFechamento(r.dados)) {
      aoConcluir(r.dados.created ? `Caixa nº ${r.dados.closed.number} encerrado.` : `O caixa nº ${r.dados.closed.number} já estava encerrado.`);
      return;
    }
    if (r.tipo === "conflito" && r.codigo === "CONFERENCIA_DESATUALIZADA") {
      // Nada foi gravado: relê os valores e pede a conferência de novo.
      setEnvio(concluirEnvio(inicio.estado, r));
      aoDesatualizar();
      return;
    }
    setEnvio(concluirEnvio(inicio.estado, r.tipo === "ok" ? { tipo: "rede" } : r));
  }

  const formas = resumo.byMethod.filter((t) => t.grossCents - t.refundedCents !== 0 || t.grossCount > 0);

  return (
    <form onSubmit={(e) => void enviar(e)} className="space-y-4 rounded-lg border border-border bg-card p-4" aria-labelledby="t-fech" data-testid="painel-fechamento">
      <h2 id="t-fech" className="text-base font-semibold text-ink">
        Conferência · fechar o caixa nº {numero}
        {donoEncerrando ? ` (${operador})` : ""}
      </h2>
      <NumerosDoCaixa resumo={resumo} />
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-soft">Vendido</dt>
        <dd className="tabular-nums text-ink">
          {formatarMoeda(resumo.sales.totalCents)} em {resumo.sales.count} {resumo.sales.count === 1 ? "venda" : "vendas"}
        </dd>
        <dt className="text-ink-soft">Ticket médio</dt>
        <dd className="tabular-nums text-ink">{resumo.sales.averageTicketCents === null ? "—" : formatarMoeda(resumo.sales.averageTicketCents)}</dd>
        {formas.map((t) => (
          <div key={`${t.origin}-${t.method}`} className="contents">
            <dt className="text-ink-soft">
              {t.origin === "ATENDIMENTO" ? "Atendimento · " : ""}
              {rotuloDaForma(t.method)}
            </dt>
            <dd className="tabular-nums text-ink">{formatarMoeda(t.grossCents - t.refundedCents)}</dd>
          </div>
        ))}
        <dt className="text-ink-soft">Entradas / sangrias</dt>
        <dd className="tabular-nums text-ink">
          {formatarMoeda(resumo.entriesCents)} / {formatarMoeda(resumo.withdrawalsCents)}
        </dd>
      </dl>
      {resumo.sales.receivableCount > 0 && (
        <p className="rounded-lg border border-border bg-paper-muted p-3 text-sm text-ink">
          {resumo.sales.receivableCount === 1 ? "1 venda continua" : `${resumo.sales.receivableCount} vendas continuam`} a receber ({formatarMoeda(resumo.sales.receivableCents)}). O
          fechamento não apaga a pendência.
        </p>
      )}
      <fieldset disabled={travado} className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-medium text-ink">
          Dinheiro contado na gaveta
          <input
            inputMode="decimal"
            placeholder="0,00"
            autoComplete="off"
            disabled={semConferencia}
            className={`mt-1 min-h-11 ${CLASSE_CAMPO}`}
            value={contadoTexto}
            onChange={(e) => setContadoTexto(e.target.value)}
            data-testid="valor-contado"
          />
          {contado && !contado.ok && <span className="mt-1 block text-xs text-[color:var(--color-danger)]">{contado.erro}</span>}
        </label>
        <label className="min-w-0 text-sm font-medium text-ink">
          Observação (opcional)
          <input maxLength={160} autoComplete="off" className={`mt-1 min-h-11 ${CLASSE_CAMPO}`} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
        </label>
        {donoEncerrando && (
          <label className="flex min-h-11 items-center gap-2 text-sm text-ink sm:col-span-2">
            <input type="checkbox" checked={semConferencia} onChange={(e) => setSemConferencia(e.target.checked)} data-testid="sem-conferencia" />
            Encerrar sem conferência (a diferença fica desconhecida, nunca zero)
          </label>
        )}
      </fieldset>
      <p className="rounded-lg border border-border bg-paper-muted p-3 text-sm text-ink">{aviso}</p>
      <dl role="status" className="grid gap-x-4 gap-y-1 rounded-lg border border-border p-3 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-soft">Esperado na gaveta</dt>
        <dd className="tabular-nums text-ink">{formatarMoeda(resumo.expectedCashCents)}</dd>
        <dt className="text-ink-soft">Valor contado</dt>
        <dd className="tabular-nums text-ink">{semConferencia ? "Sem conferência" : centavos === null ? "—" : formatarMoeda(centavos)}</dd>
        <dt className="text-ink-soft">Diferença</dt>
        <dd
          className={clsx(
            "font-semibold tabular-nums",
            diferenca !== undefined && tomDaDiferenca(diferenca) === "falta" && "text-[color:var(--color-danger)]",
            diferenca !== undefined && tomDaDiferenca(diferenca) === "sobra" && "text-[color:var(--color-success)]",
          )}
          data-testid="diferenca"
        >
          {diferenca === undefined ? "—" : textoDaDiferenca(diferenca)}
        </dd>
      </dl>
      {envio.fase === "recusado" && (
        <p role="alert" className="text-sm text-ink" data-testid="erro-fechamento">
          {mensagemDoCaixa(envio.resultado)}
        </p>
      )}
      {envio.fase === "incerto" && (
        <p role="alert" className="text-sm text-ink" data-testid="fechamento-incerto">
          Não foi possível confirmar o fechamento com o servidor. Enviar de novo é seguro: o mesmo pedido não fecha o caixa duas vezes.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Botao type="submit" className="min-h-11" disabled={envio.fase === "enviando" || (!travado && !pronto)} aria-busy={envio.fase === "enviando"} data-testid="encerrar-caixa">
          {envio.fase === "enviando" ? "Encerrando..." : envio.fase === "incerto" ? "Enviar de novo" : "Encerrar caixa"}
        </Botao>
        <Botao type="button" variante="fantasma" className="min-h-11" onClick={aoCancelar} disabled={envio.fase === "enviando"}>
          {envio.fase === "incerto" ? "Fechar sem confirmar" : "Cancelar"}
        </Botao>
      </div>
    </form>
  );
}
