"use client";

// Venda digitada (`/conta/venda-digitada`; docs/plans/pdv-balcao.md, seção
// 3.3): uma venda por valor informado, com descrição e cliente opcionais,
// sem produto e sem estoque. Separada do Balcão, nunca misturada com
// produtos. Regras de sempre (lib/vendas): a venda grava só a venda e o
// recebimento é à parte ("Receber agora" depois de registrada); resposta
// perdida trava o formulário e "Enviar de novo" repete a MESMA chave com o
// MESMO conteúdo; o servidor confere valor, descrição, cliente e permissão.
//
// Venda em espera (esperas.tsx; seção 3.4): a barra fica no topo. Guardar
// limpa o formulário; retomar preenche valor, descrição e cliente, e a
// confirmação leva a espera com a versão retomada. `?espera=<id>` retoma ao
// abrir; `?esperas=1` abre a lista.
import { useRef, useState } from "react";
import { CLASSE_AJUDA, CLASSE_CAMPO, CLASSE_ROTULO } from "@/components/estoque/comum";
import { Botao } from "@/components/ui/button";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { acaoAdministrativa, novaChaveDeFormulario } from "@/lib/administracao/api-contas";
import type { ComEspera, EsperaRetomada } from "@/lib/api/esperas-api";
import { caminhoVendaDigitada, ehVendaGravada, type ClienteDaBusca, type CorpoDaVendaDigitada, type RecebimentoDeVenda, type Venda } from "@/lib/api/vendas-api";
import { formatarMoeda } from "@/lib/format";
import { clienteDoPedido, mensagemDaRecusa, type ModoDoCliente } from "@/lib/vendas/apresentacao";
import { concluirEnvio, descartarRecusa, formularioTravado, iniciarEnvio, novoEnvio, type EstadoDoEnvio } from "@/lib/vendas/envio";
import { camposDaEsperaDigitada, corpoDaEsperaDigitada, ehEsperaAlterada, mensagemDaEspera } from "@/lib/vendas/espera";
import { MAXIMO_DA_DESCRICAO, corpoDaVendaDigitada, lerValorDigitado, problemaDaDescricao } from "@/lib/vendas/venda-digitada";
import { ClienteDoBalcao } from "./cliente-do-balcao";
import { BarraDeEsperas } from "./esperas";
import { useEsperaNaTela } from "./use-esperas";
import { VendaConcluida } from "./venda-concluida";

export function VendaDigitada({
  tenantId,
  podeReceber,
  podeCadastrarCliente,
}: {
  tenantId: string;
  podeReceber: boolean;
  /** Área CLIENTES_GERENCIAR: cadastro rápido na escolha de cliente. */
  podeCadastrarCliente: boolean;
}) {
  const [valor, setValor] = useState("");
  const [descricao, setDescricao] = useState("");
  const [modoCliente, setModoCliente] = useState<ModoDoCliente>("balcao");
  const [cliente, setCliente] = useState<ClienteDaBusca | null>(null);
  const [tentou, setTentou] = useState(false);
  const [envio, setEnvio] = useState<EstadoDoEnvio<CorpoDaVendaDigitada & ComEspera>>(() => novoEnvio(novaChaveDeFormulario()));
  const [concluida, setConcluida] = useState<{
    venda: Venda;
    criada: boolean;
    recebimento: RecebimentoDeVenda | null;
  } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const emVoo = useRef(false);

  const lido = lerValorDigitado(valor);
  const problemaDoValor = lido.ok ? null : lido.erro;
  const problemaDescricao = problemaDaDescricao(descricao);
  const doCliente = clienteDoPedido(modoCliente, cliente);
  const pronto = lido.ok && !problemaDescricao && doCliente.ok;
  const corpoDaEspera = (chave: string) => (doCliente.ok ? corpoDaEsperaDigitada({ valor, descricao, consumerId: doCliente.consumerId }, chave) : null);
  const espera = useEsperaNaTela({ tenantId, tipo: "DIGITADA", corpoDaEspera, aplicar: abrirEspera, limpar: novaVenda, avisar: setAviso });
  const vendaTravada = formularioTravado(envio);
  const travado = vendaTravada || espera.ocupada;
  const preenchida = valor.trim() !== "" || descricao.trim() !== "" || cliente !== null;

  /** O pedido mudou depois de uma recusa: a mensagem dela deixa de valer. */
  function mudou() {
    setEnvio(descartarRecusa);
    espera.esperas.esquecerRecusa();
  }

  /** Preenche com a espera lida agora (só setters). */
  function abrirEspera(e: EsperaRetomada) {
    const campos = camposDaEsperaDigitada(e);
    setValor(campos.valor);
    setDescricao(campos.descricao);
    setModoCliente(campos.cliente ? "cliente" : "balcao");
    setCliente(campos.cliente);
    setTentou(false);
    setEnvio(novoEnvio(novaChaveDeFormulario()));
  }

  async function confirmar() {
    if (emVoo.current) return;
    setTentou(true);
    // A espera retomada vai no corpo: um reenvio leva a mesma referência.
    const inicio = iniciarEnvio(envio, (chave) => {
      const corpo = doCliente.ok ? corpoDaVendaDigitada({ valor, descricao, consumerId: doCliente.consumerId }, chave) : null;
      return corpo && espera.referencia ? { ...corpo, draft: espera.referencia } : corpo;
    });
    if (!inicio) return;
    emVoo.current = true;
    setEnvio(inicio.estado);
    setAviso(null);
    const r = await acaoAdministrativa(caminhoVendaDigitada(tenantId), "POST", inicio.corpo);
    emVoo.current = false;
    espera.depoisDaVenda(r.tipo === "ok" && !ehVendaGravada(r.dados) ? { tipo: "rede" } : r);
    if (r.tipo === "ok" && ehVendaGravada(r.dados)) {
      setConcluida({
        venda: r.dados.sale,
        criada: r.dados.created,
        recebimento: null,
      });
      return;
    }
    if (r.tipo === "ok") {
      setEnvio(concluirEnvio(inicio.estado, { tipo: "rede" }));
      return;
    }
    const proximo = concluirEnvio(inicio.estado, r);
    setEnvio(proximo);
    if (proximo.fase === "recusado" && r.tipo === "conflito" && (r.codigo === "CLIENTE_UNIFICADO" || r.codigo === "CLIENTE_NAO_ENCONTRADO")) setCliente(null);
  }

  /** Só depois de um resultado confirmado: outra venda, com outra chave. */
  function novaVenda() {
    espera.soltar();
    espera.esperas.esquecerRecusa();
    setValor("");
    setDescricao("");
    setModoCliente("balcao");
    setCliente(null);
    setTentou(false);
    setConcluida(null);
    setEnvio(novoEnvio(novaChaveDeFormulario()));
  }

  if (concluida) {
    return (
      <Cartao>
        <VendaConcluida
          tenantId={tenantId}
          venda={concluida.venda}
          criada={concluida.criada}
          recebimento={concluida.recebimento}
          podeReceber={podeReceber}
          aoReceber={(p) => setConcluida({ ...concluida, recebimento: p })}
          aoNovaVenda={novaVenda}
        />
      </Cartao>
    );
  }

  const textoDoBotao =
    envio.fase === "enviando"
      ? "Registrando..."
      : envio.fase === "incerto"
        ? "Enviar de novo"
        : lido.ok
          ? `Registrar venda · ${formatarMoeda(lido.centavos)}`
          : "Registrar venda";

  return (
    <Cartao>
      <div className="overflow-hidden rounded-t-[var(--radius-card)]">
        <BarraDeEsperas
          tenantId={tenantId}
          tipo="DIGITADA"
          tela={espera}
          podeGuardar={pronto && corpoDaEspera("-") !== null}
          conteudoAtual={preenchida ? "A venda digitada atual tem dados preenchidos." : null}
          desativado={vendaTravada}
        />
        {aviso && (
          <p role="status" className="mx-3.5 mt-2 text-sm text-ink" data-testid="aviso-da-venda-digitada">
            {aviso}
          </p>
        )}
      </div>
      <CartaoCorpo className="space-y-5" data-testid="venda-digitada">
        <form
          id="form-venda-digitada"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void confirmar();
          }}
        >
          <fieldset disabled={travado} className="space-y-5">
            <div>
              <label htmlFor="valor-digitado" className={CLASSE_ROTULO}>
                Valor da venda
              </label>
              <div className="relative mt-1 max-w-xs">
                <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-lg font-semibold text-ink-soft">
                  R$
                </span>
                <input
                  id="valor-digitado"
                  className={`${CLASSE_CAMPO} min-h-12 pl-11 text-xl font-bold tabular-nums sm:text-xl`}
                  inputMode="decimal"
                  autoComplete="off"
                  autoFocus
                  placeholder="0,00"
                  value={valor}
                  aria-invalid={tentou && !!problemaDoValor}
                  aria-describedby="ajuda-valor"
                  onChange={(e) => {
                    setValor(e.target.value);
                    mudou();
                  }}
                  data-testid="valor-digitado"
                />
              </div>
              <p id="ajuda-valor" className={tentou && problemaDoValor ? "mt-1 text-sm text-ink" : CLASSE_AJUDA} data-testid="ajuda-valor">
                {tentou && problemaDoValor ? problemaDoValor : "O valor inteiro da venda, como 45,90."}
              </p>
            </div>

            <div>
              <label htmlFor="descricao-digitada" className={CLASSE_ROTULO}>
                Descrição <span className="font-normal text-ink-soft">(opcional)</span>
              </label>
              <input
                id="descricao-digitada"
                className={`${CLASSE_CAMPO} mt-1 min-h-11 text-base sm:text-sm`}
                maxLength={MAXIMO_DA_DESCRICAO}
                autoComplete="off"
                placeholder="Ex.: Atendimento avulso"
                value={descricao}
                aria-describedby="ajuda-descricao"
                onChange={(e) => {
                  setDescricao(e.target.value);
                  mudou();
                }}
                data-testid="descricao-digitada"
              />
              <p id="ajuda-descricao" className={problemaDescricao ? "mt-1 text-sm text-ink" : CLASSE_AJUDA}>
                {problemaDescricao ?? `Sem descrição, a venda aparece como “Venda digitada”. ${descricao.length}/${MAXIMO_DA_DESCRICAO}`}
              </p>
            </div>
          </fieldset>
        </form>

        {/* A busca de cliente fica fora do formulário: Enter nela não registra a venda. */}
        <div className="rounded-[var(--radius-card)] border border-border bg-paper-muted/50 px-3.5 py-2">
          <ClienteDoBalcao
            tenantId={tenantId}
            modo={modoCliente}
            aoTrocarModo={(m) => {
              setModoCliente(m);
              if (m === "balcao") setCliente(null);
              mudou();
            }}
            cliente={cliente}
            aoEscolher={(c) => {
              setCliente(c);
              mudou();
            }}
            desativado={travado}
            podeCadastrar={podeCadastrarCliente}
          />
        </div>
        {!doCliente.ok && (
          <p className="text-sm font-medium text-ink" data-testid="cliente-pendente">
            {doCliente.problema}
          </p>
        )}

        {envio.fase === "recusado" && (
          <p role="alert" className="text-sm text-ink" data-testid="erro-venda">
            {mensagemDaEspera(envio.resultado, "confirmar") ?? mensagemDaRecusa(envio.resultado)} Nada foi gravado.
            {ehEsperaAlterada(envio.resultado) && espera.aberta && (
              <button type="button" className="ml-1 min-h-11 font-semibold text-[color:var(--color-accent-hover)] underline" onClick={() => void espera.abrirVersaoAtual()} data-testid="abrir-versao-atual-venda">
                Abrir a versão atual
              </button>
            )}
          </p>
        )}
        {envio.fase === "incerto" && (
          <p role="alert" className="text-sm text-ink" data-testid="venda-incerta">
            Não foi possível confirmar com o servidor. A venda pode ter sido gravada. “Enviar de novo” repete exatamente o mesmo pedido: se ele já foi gravado,
            o servidor devolve a mesma venda, sem criar outra.
          </p>
        )}

        <div className="space-y-2">
          <Botao
            type="submit"
            form="form-venda-digitada"
            className="min-h-12 w-full sm:w-auto sm:min-w-64"
            disabled={envio.fase === "enviando" || espera.ocupada || (!vendaTravada && tentou && !pronto)}
            aria-busy={envio.fase === "enviando"}
            data-testid="confirmar-venda-digitada"
          >
            {textoDoBotao}
          </Botao>
          <p className="text-xs text-ink-soft">Registra só a venda, sem produto e sem mexer no estoque. O recebimento é registrado depois, à parte.</p>
        </div>
      </CartaoCorpo>
    </Cartao>
  );
}
