"use client";

// Abrir o próprio caixa (Meu caixa), com valor inicial opcional. Uma chave por
// formulário: sem resposta, "Enviar de novo" repete a MESMA chave; o servidor
// devolve o caixa já aberto e nunca abre dois (lib/vendas/envio.ts).
import { useRef, useState, type FormEvent } from "react";
import { Botao } from "@/components/ui/button";
import { CLASSE_CAMPO } from "@/components/estoque/comum";
import { acaoAdministrativa, novaChaveDeFormulario } from "@/lib/administracao/api-contas";
import { caminhoCaixas, ehCaixaAberto, type CorpoDaAbertura } from "@/lib/api/caixa-api";
import { mensagemDoCaixa, valorDoCampo } from "@/lib/caixa/caixa";
import { concluirEnvio, formularioTravado, iniciarEnvio, novoEnvio, type EstadoDoEnvio } from "@/lib/vendas/envio";
import { formatarMoeda } from "@/lib/format";

export function AbrirCaixa({ tenantId, nome, aoAbrir }: { tenantId: string; nome: string; aoAbrir: (mensagem: string) => void }) {
  const [inicialTexto, setInicialTexto] = useState("");
  const [envio, setEnvio] = useState<EstadoDoEnvio<CorpoDaAbertura>>(() => novoEnvio(novaChaveDeFormulario()));
  const emVoo = useRef(false);
  const travado = formularioTravado(envio);
  const inicial = valorDoCampo(inicialTexto, 0);

  async function enviar(evento?: FormEvent) {
    evento?.preventDefault();
    if (emVoo.current) return;
    const inicio = iniciarEnvio(envio, (chave) => (inicial.ok ? { requestKey: chave, openingCents: inicial.centavos } : null));
    if (!inicio) return;
    emVoo.current = true;
    setEnvio(inicio.estado);
    const r = await acaoAdministrativa(caminhoCaixas(tenantId), "POST", inicio.corpo);
    emVoo.current = false;
    if (r.tipo === "ok" && ehCaixaAberto(r.dados)) {
      aoAbrir(r.dados.created ? `Caixa nº ${r.dados.session.number} aberto.` : `O caixa nº ${r.dados.session.number} já estava aberto.`);
      return;
    }
    setEnvio(concluirEnvio(inicio.estado, r.tipo === "ok" ? { tipo: "rede" } : r));
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="space-y-3 rounded-lg border border-border bg-card p-4" aria-labelledby="t-abrir" data-testid="abrir-caixa">
      <h2 id="t-abrir" className="text-base font-semibold text-ink">
        Abrir o seu caixa
      </h2>
      <fieldset disabled={travado} className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-medium text-ink">
          Operador (conta conectada)
          <input readOnly value={nome} className={`mt-1 min-h-11 ${CLASSE_CAMPO}`} aria-label="Operador" />
        </label>
        <label className="min-w-0 text-sm font-medium text-ink">
          Valor inicial na gaveta (opcional; vazio é R$ 0,00)
          <input
            inputMode="decimal"
            placeholder="0,00"
            autoComplete="off"
            className={`mt-1 min-h-11 ${CLASSE_CAMPO}`}
            value={inicialTexto}
            onChange={(e) => setInicialTexto(e.target.value)}
            data-testid="valor-inicial"
          />
        </label>
      </fieldset>
      <p role="status" className="text-sm">
        {inicial.ok ? (
          <span className="text-ink-soft">
            Data e hora são registradas ao abrir. Valor inicial: {formatarMoeda(inicial.centavos)}. Outros caixas abertos não interferem neste.
          </span>
        ) : (
          <span className="text-[color:var(--color-danger)]">Valor inválido. Use, por exemplo, 100,00.</span>
        )}
      </p>
      {envio.fase === "recusado" && (
        <p role="alert" className="text-sm text-ink" data-testid="erro-abrir">
          {mensagemDoCaixa(envio.resultado)}
        </p>
      )}
      {envio.fase === "incerto" && (
        <p role="alert" className="text-sm text-ink">
          Não foi possível confirmar a abertura. Enviar de novo é seguro: o mesmo pedido não abre dois caixas.
        </p>
      )}
      <Botao type="submit" className="min-h-11" disabled={envio.fase === "enviando" || (!travado && !inicial.ok)} aria-busy={envio.fase === "enviando"} data-testid="confirmar-abrir">
        {envio.fase === "enviando" ? "Abrindo..." : envio.fase === "incerto" ? "Enviar de novo" : "Abrir caixa"}
      </Botao>
    </form>
  );
}
