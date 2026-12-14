"use client";

// Cartão "Mensagens automáticas pelo WhatsApp" da ficha do cliente (etapa 2
// do consentimento; docs/plans/whatsapp-oficial-etapa-2-consentimento.md).
//
// - Lê a situação ao abrir e depois de cada registro ou edição do cadastro;
//   nunca em segundo plano.
// - Aceite e nova autorização: quem gerencia clientes. Pedido para parar:
//   também quem só consulta (D6). O servidor confere de novo.
// - Toda escrita leva a versão do cadastro lida e a declaração marcada; nada é
//   reenviado sozinho. Repetir pela pessoa é seguro (idempotente pelo estado).
// - Enquanto o envio estiver desligado, o cartão diz isso e não promete envio.
import { useCallback, useEffect, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";
import clsx from "clsx";
import { Botao } from "@/components/ui/button";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import type { FalhaClientesReal } from "@/lib/api/consumers-api";
import {
  lerConsentimentoDoWhatsapp,
  registrarConsentimentoDoWhatsapp,
  type CanalDoAceite,
  type ConsentimentoDoWhatsapp,
  type RetiradaDoWhatsapp,
} from "@/lib/api/consumers-whatsapp-api";
import {
  CANAIS,
  ROTULO_CANAL,
  dataCurta,
  declaracaoDaNovaAutorizacao,
  declaracaoDoAceite,
  mensagemFalhaWhatsapp,
  mostrarAvisoDeNumeroNovo,
  perguntaDaRetirada,
  rotuloDaOrigem,
} from "@/lib/clientes/whatsapp-consentimento";
import { ConteudoDoCartao } from "./whatsapp-consentimento-conteudo";

type Estado =
  | { status: "carregando" }
  | { status: "pronto"; dados: ConsentimentoDoWhatsapp }
  | { status: "falha"; falha: FalhaClientesReal };

type Passo =
  | { modo: "aceite" }
  | { modo: "retomada"; retirada: RetiradaDoWhatsapp }
  | { modo: "retirada" };

interface Props {
  tenantId: string;
  consumerId: string;
  /** Telefone atual do cadastro. */
  telefone: string | null;
  /** Telefone antes da última edição salva nesta ficha, ou `null`: com ele
   * diferente do atual e o número novo sem registro, o aviso T6 aparece. */
  telefoneAnterior: string | null;
  /** Versão do cadastro na ficha: a ficha relida relê o cartão. */
  versaoDaFicha: string;
  estabelecimento: string;
  podeAceite: boolean;
  podeRetirada: boolean;
  /** 409 `CLIENTE_ALTERADO`: a página relê a ficha. */
  aoCadastroAlterado: () => void;
}

export function WhatsappConsentimento({
  tenantId,
  consumerId,
  telefone,
  telefoneAnterior,
  versaoDaFicha,
  estabelecimento,
  podeAceite,
  podeRetirada,
  aoCadastroAlterado,
}: Props) {
  const [estado, setEstado] = useState<Estado>({ status: "carregando" });
  const [passo, setPasso] = useState<Passo | null>(null);
  const [canal, setCanal] = useState<CanalDoAceite | null>(null);
  const [declarou, setDeclarou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<FalhaClientesReal | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const sequencia = useRef(0);

  const ler = useCallback(
    (signal?: AbortSignal) => {
      sequencia.current += 1;
      const minha = sequencia.current;
      void (async () => {
        const r = await lerConsentimentoDoWhatsapp(tenantId, consumerId, signal);
        if (minha !== sequencia.current || signal?.aborted) return;
        setEstado(r.ok ? { status: "pronto", dados: r.dados } : { status: "falha", falha: r.falha });
      })();
    },
    [tenantId, consumerId],
  );

  useEffect(() => {
    const controller = new AbortController();
    setEstado({ status: "carregando" });
    ler(controller.signal);
    return () => controller.abort();
  }, [ler, versaoDaFicha, telefone]);

  function abrir(novo: Passo) {
    setPasso(novo);
    setCanal(null);
    setDeclarou(false);
    setFalha(null);
    setAviso(null);
  }

  function fechar() {
    if (enviando) return;
    setPasso(null);
    setFalha(null);
  }

  async function confirmar() {
    if (!passo || estado.status !== "pronto" || enviando) return;
    if (passo.modo !== "retirada" && !canal) return;
    if (!declarou) return;
    setEnviando(true);
    setFalha(null);
    const versao = estado.dados.updatedAt;
    const r = await registrarConsentimentoDoWhatsapp(
      tenantId,
      consumerId,
      passo.modo === "retirada"
        ? { tipo: "OPT_OUT", declaracao: true, expectedUpdatedAt: versao }
        : {
            tipo: "OPT_IN",
            canal: canal!,
            declaracao: true,
            expectedUpdatedAt: versao,
            ...(passo.modo === "retomada" ? { retomada: { idDaRetirada: passo.retirada.id, declaracao: true as const } } : {}),
          },
    );
    setEnviando(false);
    if (r.ok) {
      setEstado({ status: "pronto", dados: r.dados });
      setPasso(null);
      setAviso(
        r.dados.gravado === false
          ? "Já estava registrado assim. Nada mudou."
          : passo.modo === "retirada"
            ? "Pedido para parar registrado."
            : "Autorização registrada.",
      );
      return;
    }
    const f = r.falha;
    if (f.tipo === "retirada_anterior" && f.retirada) {
      // O cliente tinha pedido para parar: passo próprio, com nova declaração.
      setPasso({ modo: "retomada", retirada: f.retirada });
      setDeclarou(false);
      setFalha(f);
      return;
    }
    if (f.tipo === "retirada_alterada") {
      ler();
      if (f.retirada) setPasso({ modo: "retomada", retirada: f.retirada });
      else setPasso(null);
      setDeclarou(false);
      setFalha(f);
      if (!f.retirada) setAviso(mensagemFalhaWhatsapp(f));
      return;
    }
    if (f.tipo === "cliente_alterado") {
      setPasso(null);
      setAviso(mensagemFalhaWhatsapp(f));
      aoCadastroAlterado();
      return;
    }
    setFalha(f);
  }

  return (
    <Cartao>
      <CartaoCorpo className="space-y-3" data-testid="ficha-whatsapp">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
          <MessageCircle size={16} aria-hidden="true" />
          Mensagens automáticas pelo WhatsApp
        </h2>

        {estado.status === "carregando" && <Skeleton className="h-16 w-full" />}

        {estado.status === "falha" && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-ink">
              {mensagemFalhaWhatsapp(estado.falha)}
            </p>
            {estado.falha.tipo !== "sem_permissao" && estado.falha.tipo !== "sem_acesso" && (
              <Botao type="button" variante="secundaria" tamanho="sm" onClick={() => ler()}>
                Tentar novamente
              </Botao>
            )}
          </div>
        )}

        {estado.status === "pronto" && (
          <ConteudoDoCartao
            dados={estado.dados}
            aviso={aviso}
            numeroNovo={mostrarAvisoDeNumeroNovo(telefoneAnterior, telefone, estado.dados)}
            podeAceite={podeAceite}
            podeRetirada={podeRetirada}
            aoAceite={() => abrir({ modo: "aceite" })}
            aoRetomada={(retirada) => abrir({ modo: "retomada", retirada })}
            aoRetirada={() => abrir({ modo: "retirada" })}
          />
        )}

        <Modal
          aberto={passo !== null}
          aoFechar={fechar}
          titulo={
            passo?.modo === "retirada"
              ? "Pedido para parar"
              : passo?.modo === "retomada"
                ? "Nova autorização"
                : "Registrar autorização"
          }
          rodape={
            <>
              <Botao type="button" variante="secundaria" onClick={fechar} disabled={enviando}>
                Cancelar
              </Botao>
              <Botao
                type="button"
                variante={passo?.modo === "retirada" ? "perigo" : "primaria"}
                onClick={() => void confirmar()}
                disabled={enviando || !declarou || (passo?.modo !== "retirada" && !canal)}
                aria-busy={enviando}
                data-testid="whatsapp-confirmar"
              >
                {enviando ? "Registrando..." : "Confirmar"}
              </Botao>
            </>
          }
        >
          {passo && (
            <div className="space-y-4" data-testid={`whatsapp-passo-${passo.modo}`}>
              {passo.modo === "retomada" && (
                <p className="rounded-[var(--radius-control)] border border-border bg-warning-soft p-3 text-ink" data-testid="whatsapp-retirada-anterior">
                  O cliente pediu para parar em {dataCurta(passo.retirada.desde)} ({rotuloDaOrigem(passo.retirada.origem)}). Só registre se ele
                  pediu, depois disso, para voltar a receber.
                </p>
              )}

              {passo.modo !== "retirada" && (
                <fieldset className="space-y-2">
                  <legend className="mb-1 font-medium text-ink">Como o cliente autorizou?</legend>
                  <div role="radiogroup" aria-label="Canal da autorização" className="grid gap-2 sm:grid-cols-3">
                    {CANAIS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={canal === c}
                        onClick={() => setCanal(c)}
                        className={clsx(
                          "min-h-11 rounded-[var(--radius-control)] border px-3 py-2.5 text-sm font-semibold transition-colors",
                          canal === c
                            ? "border-accent bg-accent-soft text-[color:var(--color-accent-hover)]"
                            : "border-border-control bg-card text-ink hover:bg-paper-muted",
                        )}
                        data-testid={`whatsapp-canal-${c}`}
                      >
                        {ROTULO_CANAL[c]}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}

              {passo.modo === "retirada" && <p className="text-ink">{perguntaDaRetirada(estabelecimento)}</p>}

              <label className="flex min-h-11 cursor-pointer items-start gap-3 text-ink">
                <input
                  type="checkbox"
                  checked={declarou}
                  onChange={(e) => setDeclarou(e.target.checked)}
                  className="mt-0.5 size-5 shrink-0 accent-[color:var(--color-accent)]"
                  data-testid="whatsapp-declaracao"
                />
                <span>
                  {passo.modo === "retirada"
                    ? "Confirmo que o próprio cliente pediu para não receber mais estas mensagens."
                    : passo.modo === "retomada"
                      ? declaracaoDaNovaAutorizacao(dataCurta(passo.retirada.desde), canal, estabelecimento)
                      : declaracaoDoAceite(canal, estabelecimento)}
                </span>
              </label>

              {falha && (
                <p role="alert" className="text-sm text-ink" data-testid="whatsapp-falha">
                  {mensagemFalhaWhatsapp(falha)}
                </p>
              )}
            </div>
          )}
        </Modal>
      </CartaoCorpo>
    </Cartao>
  );
}
