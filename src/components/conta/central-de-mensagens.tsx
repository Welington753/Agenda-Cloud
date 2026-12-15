"use client";

// Central de mensagens da Agenda (etapa 3): confirmação e lembretes enviados à
// mão pelo WhatsApp do funcionário, pelo link oficial `wa.me`. Regras em
// lib/contato/central-de-mensagens.ts; chamadas em lib/api/whatsapp-manual-api.ts.
//
// Requisições só por ação humana: abrir a Agenda, voltar à tela depois de
// 60 s, "Atualizar" e os botões de cada mensagem. Entre leituras, UM
// temporizador local move as mensagens entre as abas (horário de envio, prazo,
// fim da reserva) sem chamar o servidor; com a aba em segundo plano nada é
// pedido. Quem decide se a mensagem pode ser aberta é o servidor, de novo, no
// `abrir`.
//
// "Enviada" é sempre a declaração de quem enviou: o WhatsApp não informa nada
// ao TimVix. Por isso a pergunta "Enviou?" fica na tela (e volta da lista do
// servidor) até alguém responder, mesmo que o celular descarte a aba.
import { useCallback, useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import { IconeWhatsapp } from "@/components/ui/icone-whatsapp";
import { PainelLateral } from "@/components/ui/painel-lateral";
import { Botao } from "@/components/ui/button";
import {
  abrirMensagem,
  declararEnvio,
  lerCentralDeMensagens,
  liberarMensagem,
  type CentralDeMensagens as Central,
  type FalhaDaCentral,
  type MensagemDaCentral,
  type OpcoesDaAbertura,
} from "@/lib/api/whatsapp-manual-api";
import {
  ABAS,
  aberturasSemResposta,
  agoraEstimado,
  atrasoDoTemporizador,
  AVISO_DO_ENVIO,
  avisoDaDeclaracao,
  contagemDoSelo,
  desvioDoRelogio,
  EXPLICACAO_DA_DECLARACAO,
  mensagemDaFalha,
  mensagemDaRecusa,
  proximoVencimento,
  reagrupar,
  RELEITURA_MINIMA_MS,
  textoDaAbertura,
  textoDoAlerta,
  VAZIO_DA_ABA,
  type AbaDaCentral,
} from "@/lib/contato/central-de-mensagens";
import { linkWhatsapp, mensagemManual } from "@/lib/contato/whatsapp";
import { ItemDaCentral, type Retorno } from "./central-de-mensagens-item";

type Leitura =
  | { status: "carregando" }
  | { status: "falha"; texto: string }
  | { status: "pronta"; central: Central; desvio: number };

interface Props {
  tenantId: string;
}

function textoDaFalha(f: FalhaDaCentral, tz: string | null): string {
  return f.tipo === "recusa" ? mensagemDaRecusa(f.recusa, tz) : mensagemDaFalha(f);
}

export function CentralDeMensagens({ tenantId }: Props) {
  const [leitura, setLeitura] = useState<Leitura>({ status: "carregando" });
  const [aberta, setAberta] = useState(false);
  const [aba, setAba] = useState<AbaDaCentral>("pendentes");
  const [relogio, setRelogio] = useState(() => new Date());
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [retornos, setRetornos] = useState<Record<string, Retorno>>({});
  /** Link do WhatsApp das tentativas que ESTA tela abriu (o telefone não vem na lista). */
  const [resultado, setResultado] = useState<{ tipo: "aviso" | "erro"; texto: string } | null>(null);
  const [links, setLinks] = useState<Record<string, string>>({});
  const ultimaLeitura = useRef(0);
  const lendo = useRef<AbortController | null>(null);

  const ler = useCallback(async () => {
    lendo.current?.abort();
    const controle = new AbortController();
    lendo.current = controle;
    ultimaLeitura.current = Date.now();
    const r = await lerCentralDeMensagens(tenantId, controle.signal);
    if (controle.signal.aborted) return;
    const agora = new Date();
    if (r.ok) {
      setLeitura({ status: "pronta", central: r.dados, desvio: desvioDoRelogio(r.dados.agora, agora) });
    } else {
      setLeitura((atual) =>
        atual.status === "pronta" ? atual : { status: "falha", texto: mensagemDaFalha(r.falha.tipo === "recusa" ? { tipo: "indisponivel" } : r.falha) },
      );
    }
    setRelogio(agora);
  }, [tenantId]);

  // Uma leitura ao abrir a Agenda (selo).
  useEffect(() => {
    void ler();
    return () => lendo.current?.abort();
  }, [ler]);

  // Voltar à tela (inclusive do WhatsApp no celular): relê se passou 1 minuto.
  useEffect(() => {
    function aoVoltar() {
      if (document.visibilityState === "visible" && Date.now() - ultimaLeitura.current > RELEITURA_MINIMA_MS) void ler();
    }
    document.addEventListener("visibilitychange", aoVoltar);
    return () => document.removeEventListener("visibilitychange", aoVoltar);
  }, [ler]);

  const central = leitura.status === "pronta" ? leitura.central : null;
  const desvio = leitura.status === "pronta" ? leitura.desvio : 0;
  const agora = agoraEstimado(relogio, desvio);
  const visivel = central ? reagrupar(central, agora) : null;

  // Temporizador local até a próxima mudança de aba ou de reserva.
  useEffect(() => {
    if (!central) return;
    const instante = agoraEstimado(relogio, desvio);
    const atraso = atrasoDoTemporizador(proximoVencimento(reagrupar(central, instante), instante), instante);
    if (atraso === null) return;
    const t = window.setTimeout(() => setRelogio(new Date()), atraso);
    return () => window.clearTimeout(t);
  }, [central, desvio, relogio]);

  const tz = central?.fusoHorario ?? null;
  const selo = visivel ? contagemDoSelo(visivel) : 0;

  function definirRetorno(id: string, r: Retorno | null) {
    setRetornos((atual) => {
      const novo = { ...atual };
      if (r) novo[id] = r;
      else delete novo[id];
      return novo;
    });
  }

  async function abrir(m: MensagemDaCentral, opcoes: OpcoesDaAbertura = {}) {
    // A janela nasce no clique (senão o navegador bloqueia) e só recebe o
    // endereço depois que o servidor reservou a mensagem.
    const janela = window.open("", "_blank");
    if (janela) janela.opener = null;
    setOcupada(m.id);
    definirRetorno(m.id, null);
    const r = await abrirMensagem(tenantId, m.id, opcoes);
    setOcupada(null);
    if (!r.ok) {
      janela?.close();
      const f = r.falha;
      if (f.tipo === "recusa" && f.recusa.code === "EM_ENVIO_POR_VOCE" && f.recusa.tentativaId) {
        definirRetorno(m.id, { tipo: "minha_em_aberto", texto: mensagemDaRecusa(f.recusa, tz), tentativaId: f.recusa.tentativaId });
        return;
      }
      if (f.tipo === "recusa" && f.recusa.code === "ABERTA_ANTES_SEM_CONFIRMACAO") {
        const detalhe = f.recusa.alerta ? textoDoAlerta(f.recusa.alerta, tz) : mensagemDaRecusa(f.recusa, tz);
        definirRetorno(m.id, { tipo: "ciente", texto: detalhe });
        return;
      }
      definirRetorno(m.id, { tipo: "erro", texto: textoDaFalha(f, tz) });
      void ler();
      return;
    }
    const a = r.dados;
    const href = linkWhatsapp(
      a.telefone,
      mensagemManual(a.tipo, { nomeCliente: a.cliente, estabelecimento: a.estabelecimento, inicio: a.inicio, timezone: a.fusoHorario }) ??
        undefined,
    );
    if (!href) {
      janela?.close();
      await liberarMensagem(tenantId, m.id, a.tentativaId);
      definirRetorno(m.id, { tipo: "erro", texto: "Não foi possível montar o link do WhatsApp para este telefone." });
      void ler();
      return;
    }
    setLinks((atual) => ({ ...atual, [a.tentativaId]: href }));
    if (janela) janela.location.href = href;
    else definirRetorno(m.id, { tipo: "aviso", texto: "O navegador bloqueou a nova janela. Use “Reabrir WhatsApp” abaixo." });
    await ler();
  }

  async function responder(id: string, tentativaId: string, enviou: boolean) {
    // O resultado fica no topo do painel: a mensagem pode mudar de aba
    // (Enviadas) ou sair da lista com a releitura.
    setOcupada(id);
    definirRetorno(id, null);
    setResultado(null);
    if (enviou) {
      const r = await declararEnvio(tenantId, id, tentativaId);
      setResultado(r.ok ? { tipo: "aviso", texto: avisoDaDeclaracao(r.dados.situacao) } : { tipo: "erro", texto: textoDaFalha(r.falha, tz) });
    } else {
      const r = await liberarMensagem(tenantId, id, tentativaId);
      if (!r.ok) setResultado({ tipo: "erro", texto: textoDaFalha(r.falha, tz) });
    }
    setOcupada(null);
    await ler();
  }

  const listaDaAba = visivel ? visivel[aba] : [];
  const avulsas = visivel ? aberturasSemResposta(visivel) : [];

  return (
    <>
      <div className="flex justify-end">
        <Botao
          type="button"
          variante="secundaria"
          tamanho="sm"
          onClick={() => {
            setAberta(true);
            if (Date.now() - ultimaLeitura.current > RELEITURA_MINIMA_MS) void ler();
          }}
          data-testid="abrir-central-de-mensagens"
          aria-label={selo ? `Mensagens, ${selo} aguardando` : "Mensagens"}
        >
          <IconeWhatsapp size={16} />
          Mensagens
          {selo > 0 && (
            <span
              data-testid="selo-central-de-mensagens"
              className="inline-flex min-w-5 items-center justify-center rounded-full bg-[var(--color-accent)] px-1.5 text-[11px] leading-5 font-semibold text-on-accent"
            >
              {selo > 99 ? "99+" : selo}
            </span>
          )}
        </Botao>
      </div>

      <PainelLateral
        aberto={aberta}
        aoFechar={() => setAberta(false)}
        titulo="Mensagens do WhatsApp"
        descricao="Confirmação e lembretes para enviar pelo seu WhatsApp."
        data-testid="central-de-mensagens"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 text-sm" data-testid="aviso-da-declaracao">
              <p className="flex items-start gap-2 text-ink">
                <IconeWhatsapp size={16} className="mt-0.5 shrink-0 text-whatsapp" />
                {AVISO_DO_ENVIO}
              </p>
              {/* O limite fica a um toque, sem ocupar o topo: o WhatsApp não
                  confirma envio nem recebimento. */}
              <details className="mt-1 ml-6 text-xs text-ink-soft">
                <summary className="w-fit cursor-pointer rounded-[var(--radius-control)] py-1 font-medium text-ink-soft underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus">
                  Por que confirmar?
                </summary>
                <p className="mt-1" data-testid="explicacao-da-declaracao">
                  {EXPLICACAO_DA_DECLARACAO}
                </p>
              </details>
            </div>
            <Botao type="button" variante="fantasma" tamanho="sm" onClick={() => void ler()} data-testid="atualizar-central">
              <RefreshCw size={14} aria-hidden="true" />
              Atualizar
            </Botao>
          </div>

          {resultado && (
            <p
              role={resultado.tipo === "erro" ? "alert" : "status"}
              data-testid="resultado-da-resposta"
              className={clsx("rounded-[var(--radius-control)] px-3 py-2 text-sm", resultado.tipo === "erro" ? "bg-danger-soft text-ink" : "bg-paper-muted text-ink")}
            >
              {resultado.texto}
            </p>
          )}
          {leitura.status === "carregando" && <p className="text-sm text-ink-soft">Carregando mensagens…</p>}
          {leitura.status === "falha" && (
            <p role="alert" className="text-sm text-danger">
              {leitura.texto}
            </p>
          )}

          {avulsas.length > 0 && (
            <section aria-label="Aguardando sua resposta" data-testid="aberturas-sem-resposta" className="flex flex-col gap-2">
              {avulsas.map((a) => (
                <div key={a.tentativaId} className="rounded-[var(--radius-control)] bg-warning-soft p-3 text-sm text-ink">
                  <p>{textoDaAbertura(a, tz)}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Botao type="button" tamanho="sm" disabled={ocupada === a.tarefaId} onClick={() => void responder(a.tarefaId, a.tentativaId, true)}>
                      Sim, enviei
                    </Botao>
                    <Botao type="button" variante="secundaria" tamanho="sm" disabled={ocupada === a.tarefaId} onClick={() => void responder(a.tarefaId, a.tentativaId, false)}>
                      Ainda não
                    </Botao>
                  </div>
                </div>
              ))}
            </section>
          )}

          {visivel && (
            <>
              <div role="tablist" aria-label="Grupos de mensagens" className="flex gap-1 overflow-hidden border-b border-border">
                {ABAS.map((a) => {
                  const n = visivel[a.id].length;
                  const ativa = aba === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      role="tab"
                      aria-selected={ativa}
                      onClick={() => setAba(a.id)}
                      data-testid={`aba-${a.id}`}
                      className={clsx(
                        "-mb-px flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center border-b-2 px-0.5 py-1 text-xs leading-tight font-medium sm:flex-row sm:gap-1 sm:text-sm",
                        "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus",
                        ativa ? "border-[color:var(--color-accent)] text-ink" : "border-transparent text-ink-soft hover:text-ink",
                      )}
                    >
                      <span>{a.rotulo}</span>
                      <span className="tabular-nums">({n > 99 ? "99+" : n})</span>
                    </button>
                  );
                })}
              </div>

              <ul role="tabpanel" className="flex flex-col gap-2" data-testid={`lista-${aba}`}>
                {listaDaAba.length === 0 && <li className="py-4 text-center text-sm text-ink-soft">{VAZIO_DA_ABA[aba]}</li>}
                {listaDaAba.map((m) => (
                  <ItemDaCentral
                    key={m.id}
                    m={m}
                    aba={aba}
                    tz={tz}
                    ocupada={ocupada === m.id}
                    retorno={retornos[m.id] ?? null}
                    desvio={desvio}
                    link={m.reserva?.minha && m.reserva.tentativaId ? (links[m.reserva.tentativaId] ?? null) : null}
                    aoAbrir={(opcoes) => void abrir(m, opcoes)}
                    aoResponder={(tentativaId, enviou) => void responder(m.id, tentativaId, enviou)}
                  />
                ))}
              </ul>
            </>
          )}
        </div>
      </PainelLateral>
    </>
  );
}
