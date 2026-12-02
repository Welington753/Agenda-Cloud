"use client";

// Movimento do caixa (entrada ou sangria, com a autorização pontual quando a
// sangria pede), no formato do protótipo do PDV (docs/plans/pdv-balcao.md,
// seção 9).
//
// Cada painel tem uma chave de pedido. Sem resposta (rede), o formulário trava
// e "Enviar de novo" repete a MESMA chave com o MESMO corpo: o servidor
// devolve o registro já gravado em vez de criar outro (lib/vendas/envio.ts).
// A senha de quem autoriza nunca entra no pedido guardado para repetir.
import { useRef, useState, type FormEvent } from "react";
import clsx from "clsx";
import { Botao } from "@/components/ui/button";
import { CLASSE_CAMPO } from "@/components/estoque/comum";
import { AutorizacaoPontual, type EscolhaDeAutorizacao } from "@/components/conta/autorizacao-pontual";
import { acaoAdministrativa, novaChaveDeFormulario, type ResultadoAcao } from "@/lib/administracao/api-contas";
import {
  caminhoMovimento,
  ehMovimentoGravado,
  type CorpoDoMovimento,
  type NivelDaSangria,
} from "@/lib/api/caixa-api";
import { aprovacaoPronta, mensagemDaAutorizacao } from "@/lib/conta/autorizacao";
import { mensagemDoCaixa, valorDoCampo } from "@/lib/caixa/caixa";
import { concluirEnvio, formularioTravado, iniciarEnvio, novoEnvio, type EstadoDoEnvio } from "@/lib/vendas/envio";
import { formatarMoeda } from "@/lib/format";

type Recusa = Exclude<ResultadoAcao<unknown>, { tipo: "ok" }>;

export function PainelDeMovimento({
  tenantId,
  numero,
  gaveta,
  podeEntrada,
  sangria,
  executor,
  aoConcluir,
  aoCancelar,
}: {
  tenantId: string;
  numero: number;
  /** Dinheiro esperado na gaveta agora (a sangria não passa dele). */
  gaveta: number;
  podeEntrada: boolean;
  sangria: NivelDaSangria;
  executor: string;
  aoConcluir: (mensagem: string) => void;
  aoCancelar: () => void;
}) {
  const tipos = [...(podeEntrada ? (["ENTRADA"] as const) : []), ...(sangria !== "BLOQUEADO" ? (["SANGRIA"] as const) : [])];
  const [tipo, setTipo] = useState<"ENTRADA" | "SANGRIA">(tipos[0] ?? "ENTRADA");
  const [valorTexto, setValorTexto] = useState("");
  const [observacao, setObservacao] = useState("");
  const [autorizacao, setAutorizacao] = useState<EscolhaDeAutorizacao>({ autorizador: "", senha: "" });
  const [envio, setEnvio] = useState<EstadoDoEnvio<Omit<CorpoDoMovimento, "approval">>>(() => novoEnvio(novaChaveDeFormulario()));
  const emVoo = useRef(false);
  const travado = formularioTravado(envio);
  const precisaAutorizacao = tipo === "SANGRIA" && sangria === "COM_AUTORIZACAO";
  const valor = valorTexto.trim() ? valorDoCampo(valorTexto, null) : null;
  const centavos = valor?.ok ? valor.centavos : null;
  const problema =
    !valorTexto.trim()
      ? null
      : !valor?.ok || centavos === null || centavos <= 0
        ? "Valor inválido: use um valor maior que zero."
        : tipo === "SANGRIA" && centavos > gaveta
          ? `Sangria maior que o dinheiro esperado na gaveta (${formatarMoeda(gaveta)}).`
          : null;
  const aprovacao = precisaAutorizacao ? aprovacaoPronta(autorizacao) : null;
  const pronto = centavos !== null && centavos > 0 && !problema && (!precisaAutorizacao || aprovacao !== null);
  const rotulo = tipo === "ENTRADA" ? "entrada" : "sangria";

  async function enviar(evento?: FormEvent) {
    evento?.preventDefault();
    if (emVoo.current) return;
    const inicio = iniciarEnvio(envio, (chave) =>
      pronto && centavos !== null ? { requestKey: chave, kind: tipo, amountCents: centavos, ...(observacao.trim() ? { note: observacao.trim() } : {}) } : null,
    );
    if (!inicio) return;
    emVoo.current = true;
    setEnvio(inicio.estado);
    const corpo: CorpoDoMovimento = { ...inicio.corpo, ...(precisaAutorizacao && aprovacao ? { approval: aprovacao } : {}) };
    const r = await acaoAdministrativa(caminhoMovimento(tenantId), "POST", corpo);
    emVoo.current = false;
    // A senha sai do campo depois de cada tentativa.
    setAutorizacao((a) => ({ ...a, senha: "" }));
    if (r.tipo === "ok" && ehMovimentoGravado(r.dados)) {
      const m = r.dados.movement;
      aoConcluir(
        r.dados.created
          ? `${m.kind === "ENTRADA" ? "Entrada" : "Sangria"} de ${formatarMoeda(m.amountCents)} registrada no caixa nº ${numero}.`
          : "Este movimento já estava registrado. Nada foi lançado de novo.",
      );
      return;
    }
    setEnvio(concluirEnvio(inicio.estado, r.tipo === "ok" ? { tipo: "rede" } : r));
  }

  const mensagem = (r: Recusa) => (precisaAutorizacao ? mensagemDaAutorizacao(r) : mensagemDoCaixa(r));

  return (
    <form onSubmit={(e) => void enviar(e)} className="space-y-3 rounded-lg border border-border bg-card p-4" aria-labelledby="t-mov" data-testid="painel-movimento">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="t-mov" className="text-base font-semibold text-ink">
          Movimento de caixa
        </h2>
        <span className="rounded-full border border-border px-2 py-0.5 text-xs text-ink-soft">Não é venda</span>
      </div>
      {tipos.length > 1 && (
        <div role="group" aria-label="Tipo de movimento" className="inline-flex rounded-[var(--radius-control)] border border-border-control p-0.5">
          {tipos.map((t) => (
            <button
              key={t}
              type="button"
              disabled={travado}
              aria-pressed={tipo === t}
              onClick={() => setTipo(t)}
              className={clsx("min-h-10 rounded-[var(--radius-control)] px-4 text-sm", tipo === t ? "bg-accent text-on-accent" : "text-ink")}
              data-testid={`tipo-${t}`}
            >
              {t === "ENTRADA" ? "Entrada" : sangria === "COM_AUTORIZACAO" ? "Sangria (com autorização)" : "Sangria"}
            </button>
          ))}
        </div>
      )}
      <p className="text-sm text-ink-soft">
        {tipo === "ENTRADA" ? "Dinheiro colocado na gaveta, por exemplo para troco." : "Dinheiro retirado da gaveta, por exemplo para o cofre."} Não entra
        no vendido nem no ticket médio.
      </p>
      <fieldset disabled={travado} className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-medium text-ink">
          Valor
          <input
            inputMode="decimal"
            placeholder="0,00"
            autoComplete="off"
            className={`mt-1 min-h-11 ${CLASSE_CAMPO}`}
            value={valorTexto}
            onChange={(e) => setValorTexto(e.target.value)}
            data-testid="valor-movimento"
          />
        </label>
        <label className="min-w-0 text-sm font-medium text-ink">
          Observação (opcional)
          <input maxLength={120} autoComplete="off" className={`mt-1 min-h-11 ${CLASSE_CAMPO}`} value={observacao} onChange={(e) => setObservacao(e.target.value)} data-testid="observacao-movimento" />
        </label>
      </fieldset>
      {precisaAutorizacao && (
        <AutorizacaoPontual
          tenantId={tenantId}
          acao="CAIXA_SANGRIA"
          detalhes={[
            { rotulo: "Valor", valor: centavos ? formatarMoeda(centavos) : "—" },
            { rotulo: "Registro", valor: `Caixa nº ${numero}${observacao.trim() ? ` · ${observacao.trim()}` : ""}` },
            { rotulo: "Quem executa", valor: executor },
          ]}
          escolha={autorizacao}
          aoMudar={setAutorizacao}
          desabilitado={envio.fase === "enviando"}
        />
      )}
      <div role="status" className="text-sm">
        {problema ? (
          <span className="text-[color:var(--color-danger)]">{problema}</span>
        ) : centavos !== null && centavos > 0 ? (
          <span className="text-ink">
            Gaveta: {formatarMoeda(gaveta)} → <strong className="tabular-nums">{formatarMoeda(tipo === "ENTRADA" ? gaveta + centavos : gaveta - centavos)}</strong>. Vendido e
            ticket médio não mudam.
          </span>
        ) : (
          <span className="text-ink-soft">Informe um valor maior que zero. Gaveta agora: {formatarMoeda(gaveta)}.</span>
        )}
      </div>
      {envio.fase === "recusado" && (
        <p role="alert" className="text-sm text-ink" data-testid="erro-movimento">
          {mensagem(envio.resultado)}
        </p>
      )}
      {envio.fase === "incerto" && (
        <p role="alert" className="text-sm text-ink" data-testid="movimento-incerto">
          Não foi possível confirmar com o servidor. Enviar de novo é seguro: são os mesmos dados, e o mesmo movimento não é lançado duas vezes.
          {precisaAutorizacao && " Quem autoriza digita a senha de novo."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Botao
          type="submit"
          className="min-h-11"
          disabled={envio.fase === "enviando" || (envio.fase === "incerto" ? precisaAutorizacao && !aprovacao : !pronto)}
          aria-busy={envio.fase === "enviando"}
          data-testid="registrar-movimento"
        >
          {envio.fase === "enviando"
            ? "Registrando..."
            : envio.fase === "incerto"
              ? "Enviar de novo"
              : pronto && centavos !== null
                ? `${precisaAutorizacao ? "Autorizar e registrar" : "Registrar"} ${rotulo} de ${formatarMoeda(centavos)}`
                : `Registrar ${rotulo}`}
        </Botao>
        <Botao type="button" variante="fantasma" className="min-h-11" onClick={aoCancelar} disabled={envio.fase === "enviando"}>
          {envio.fase === "incerto" ? "Fechar sem confirmar" : "Cancelar"}
        </Botao>
      </div>
    </form>
  );
}
