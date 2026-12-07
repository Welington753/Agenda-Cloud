"use client";

// Estorno do recebimento ou cancelamento da venda: motivo (3 a 300
// caracteres) e a senha confirmada há pouco (useAcaoSensivel pede quando o
// servidor exige). Repetir com o MESMO motivo devolve o registro já gravado,
// sem novo lançamento; por isso, sem resposta, o motivo fica travado.
//
// "Somente com autorização" (etapa 4): no lugar da senha de quem executa, a
// janela mostra o que será feito e pede quem autoriza e a senha dessa pessoa,
// que vai só no corpo desta operação e sai do campo depois de cada tentativa.
import { useState } from "react";
import { AutorizacaoPontual, type EscolhaDeAutorizacao } from "@/components/conta/autorizacao-pontual";
import { aprovacaoPronta, mensagemDaAutorizacao } from "@/lib/conta/autorizacao";
import { Botao } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { CLASSE_CAMPO } from "@/components/estoque/comum";
import { useAcaoSensivel } from "@/components/administracao/reautenticacao";
import { acaoAdministrativa, type ResultadoAcao } from "@/lib/administracao/api-contas";
import { caminhoCancelarVenda, caminhoEstornarRecebimento, ehRecebimentoGravado, ehVendaGravada, type Venda } from "@/lib/api/vendas-api";
import { formatarMoeda } from "@/lib/format";
import { identificadorDaVenda, mensagemDaRecusa } from "@/lib/vendas/apresentacao";
import { CANCELAMENTO_NO_ESTOQUE } from "@/lib/vendas/venda-digitada";

export function JanelaDeCorrecao({
  operacao,
  tenantId,
  venda,
  paymentId,
  comAutorizacao = false,
  executor = "",
  aoFechar,
  aoConcluir,
}: {
  operacao: "cancelar" | "estornar";
  tenantId: string;
  venda: Venda;
  paymentId: string | null;
  /** A ação está em "somente com autorização" para quem executa. */
  comAutorizacao?: boolean;
  /** Nome de quem executa (mostrado no resumo da autorização). */
  executor?: string;
  aoFechar: () => void;
  aoConcluir: (mensagem: string) => void;
}) {
  const executarSensivel = useAcaoSensivel();
  const [motivo, setMotivo] = useState("");
  const [escolha, setEscolha] = useState<EscolhaDeAutorizacao>({ autorizador: "", senha: "" });
  const aprovacao = comAutorizacao ? aprovacaoPronta(escolha) : null;
  const [ocupado, setOcupado] = useState(false);
  const [falha, setFalha] = useState<Exclude<ResultadoAcao<unknown>, { tipo: "ok" }> | null>(null);
  // Sem resposta, o motivo fica como foi enviado: repetir com o mesmo motivo
  // devolve o registro já gravado, sem novo lançamento.
  const incerto = falha?.tipo === "rede";
  const valido = motivo.trim().length >= 3 && (!comAutorizacao || !!aprovacao);

  async function confirmar() {
    if (ocupado || !valido) return;
    setOcupado(true);
    setFalha(null);
    const corpo = { reason: motivo.trim(), ...(aprovacao ? { approval: aprovacao } : {}) };
    const enviar = () =>
      operacao === "cancelar"
        ? acaoAdministrativa(caminhoCancelarVenda(tenantId, venda.id), "POST", corpo)
        : acaoAdministrativa(caminhoEstornarRecebimento(tenantId, paymentId ?? ""), "POST", corpo);
    // Com autorização, quem executa não confirma a própria senha: a senha é a
    // de quem autoriza, e sai do campo depois de cada tentativa.
    const r = comAutorizacao ? await enviar() : await executarSensivel(enviar);
    if (comAutorizacao) setEscolha((e) => ({ ...e, senha: "" }));
    setOcupado(false);
    if (r.tipo === "ok" && (operacao === "cancelar" ? ehVendaGravada(r.dados) : ehRecebimentoGravado(r.dados))) {
      const criado = (r.dados as { created: boolean }).created;
      aoConcluir(
        operacao === "cancelar"
          ? criado
            ? `Venda cancelada. ${CANCELAMENTO_NO_ESTOQUE[venda.kind].feito}`
            : "Esta venda já estava cancelada com este motivo."
          : criado
            ? "Recebimento estornado. O registro original continua no histórico."
            : "Este recebimento já estava estornado com este motivo.",
      );
      return;
    }
    setFalha(r.tipo === "ok" ? { tipo: "rede" } : r);
  }
  const pagamento = venda.payments.find((p) => p.id === paymentId);
  const valor = operacao === "estornar" && pagamento ? pagamento.amountCents : venda.totalCents;

  const titulo = operacao === "cancelar" ? "Cancelar a venda?" : "Estornar o recebimento?";
  return (
    <Modal
      aberto
      aoFechar={() => !ocupado && aoFechar()}
      titulo={titulo}
      rodape={
        <>
          <Botao variante="secundaria" className="min-h-11" onClick={aoFechar} disabled={ocupado}>
            Voltar
          </Botao>
          <Botao variante="perigo" className="min-h-11" onClick={() => void confirmar()} disabled={ocupado || !valido} data-testid="confirmar-correcao">
            {ocupado ? "Enviando..." : incerto ? "Repetir com o mesmo motivo" : operacao === "cancelar" ? "Cancelar venda" : "Estornar"}
          </Botao>
        </>
      }
    >
      <div className="space-y-3">
        <p>
          {operacao === "cancelar"
            ? `A venda de ${formatarMoeda(venda.totalCents)} fica cancelada${CANCELAMENTO_NO_ESTOQUE[venda.kind].aviso}. O registro não é apagado.`
            : `O estorno é do valor inteiro e entra no período de hoje. A venda continua ativa e volta a aguardar recebimento.`}
        </p>
        <label className="block text-sm font-medium">
          Motivo (pelo menos 3 letras)
          <input
            className={`mt-1 min-h-11 ${CLASSE_CAMPO}`}
            maxLength={300}
            value={motivo}
            readOnly={incerto}
            onChange={(e) => setMotivo(e.target.value)}
            data-testid="motivo-correcao"
          />
        </label>
        {comAutorizacao && (
          <AutorizacaoPontual
            tenantId={tenantId}
            acao={operacao === "cancelar" ? "VENDAS_CANCELAR" : "VENDAS_ESTORNAR_RECEBIMENTO"}
            detalhes={[
              { rotulo: "Valor", valor: formatarMoeda(valor) },
              {
                rotulo: "Registro",
                valor: `Venda de ${new Date(venda.recordedAt).toLocaleDateString("pt-BR")} por ${venda.recordedBy.name} (identificador ${identificadorDaVenda(venda.id)})`,
              },
              { rotulo: "Quem executa", valor: executor || "Você" },
            ]}
            escolha={escolha}
            aoMudar={setEscolha}
            desabilitado={ocupado}
          />
        )}
        {falha && (
          <p role="alert" className="text-sm" data-testid="erro-correcao">
            {incerto
              ? "Não foi possível confirmar com o servidor. Repetir com o mesmo motivo é seguro: se já foi feito, o servidor devolve o mesmo registro."
              : comAutorizacao
                ? mensagemDaAutorizacao(falha)
                : mensagemDaRecusa(falha)}
          </p>
        )}
      </div>
    </Modal>
  );
}
