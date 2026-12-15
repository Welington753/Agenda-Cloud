"use client";

// Uma mensagem da central (central-de-mensagens.tsx). Só desenha: as ações
// sobem para a central, que fala com o servidor.
import { useEffect, useState } from "react";
import clsx from "clsx";
import { AlertTriangle } from "lucide-react";
import { Botao, LinkBotao } from "@/components/ui/button";
import { IconeWhatsapp } from "@/components/ui/icone-whatsapp";
import type { MensagemDaCentral, OpcoesDaAbertura } from "@/lib/api/whatsapp-manual-api";
import {
  agoraEstimado,
  jaFoiAberta,
  ROTULO_DO_TIPO,
  textoDaDeclaracao,
  textoDaProxima,
  textoDaReserva,
  textoDaVencida,
  textoDoAlerta,
  textoDoAtendimento,
  textoDoTempoRestante,
  type AbaDaCentral,
} from "@/lib/contato/central-de-mensagens";

/** O que a tela sabe de uma mensagem além da lista: retorno de uma ação. */
export type Retorno =
  | { tipo: "aviso"; texto: string }
  | { tipo: "erro"; texto: string }
  /** A mesma pessoa já tinha aberto (outra aba): enviar, soltar ou abrir de novo. */
  | { tipo: "minha_em_aberto"; texto: string; tentativaId: string }
  /** Aberta antes sem confirmação: só abre de novo quem confirmar que verificou. */
  | { tipo: "ciente"; texto: string };

interface ItemProps {
  m: MensagemDaCentral;
  aba: AbaDaCentral;
  tz: string | null;
  ocupada: boolean;
  retorno: Retorno | null;
  /** Link do wa.me da tentativa que ESTA tela abriu (o telefone não vem na lista). */
  link: string | null;
  /** Diferença entre o relógio do servidor e o do aparelho (contagem da reserva). */
  desvio: number;
  aoAbrir: (opcoes?: OpcoesDaAbertura) => void;
  aoResponder: (tentativaId: string, enviou: boolean) => void;
}

/** "Reserva termina em 4:32", contado só no navegador: um intervalo de 1 s
 * enquanto a reserva está na tela, sem chamar o servidor. Quando chega a
 * zero some; a central tira a reserva no mesmo instante (reagrupar). */
function ContagemDaReserva({ expiraEm, desvio }: { expiraEm: string; desvio: number }) {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setAgora(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const texto = textoDoTempoRestante(expiraEm, agoraEstimado(agora, desvio));
  if (!texto) return null;
  // role="timer": leitor de tela não anuncia cada segundo.
  return (
    <p role="timer" className="text-xs text-ink-soft tabular-nums" data-testid="tempo-da-reserva">
      {texto}
    </p>
  );
}

/** Selo discreto do tipo, o mesmo estilo para os três (sem cor por tipo). */
function SeloDoTipo({ texto }: { texto: string }) {
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full border border-border bg-paper-muted px-2 py-0.5 text-[11px] leading-4 font-medium text-ink-soft"
      data-testid="selo-do-tipo"
    >
      {texto}
    </span>
  );
}

export function ItemDaCentral({ m, aba, tz, ocupada, retorno, link, desvio, aoAbrir, aoResponder }: ItemProps) {
  const minha = m.reserva?.minha && m.reserva.tentativaId ? m.reserva.tentativaId : null;
  const rotuloDeAbrir = jaFoiAberta(m) ? "Reabrir WhatsApp" : "Abrir no WhatsApp";
  return (
    <li className="rounded-[var(--radius-control)] border border-border bg-paper p-3 text-sm" data-testid="mensagem-da-central">
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <span className="min-w-0 font-semibold break-words text-ink">{m.cliente || "Cliente"}</span>
        <SeloDoTipo texto={ROTULO_DO_TIPO[m.tipo]} />
      </div>
      <p className="text-xs text-ink-soft">{textoDoAtendimento(m, tz)}</p>

      {aba === "proximas" && <p className="mt-1 text-ink-soft">{textoDaProxima(m, tz)}</p>}
      {aba === "enviadas" && m.declarada && <p className="mt-1 text-ink-soft">{textoDaDeclaracao(m.declarada, tz)}</p>}
      {aba === "vencidas" && <p className="mt-1 text-ink-soft">{textoDaVencida(m, tz)}</p>}

      {aba === "pendentes" && m.alerta && (
        <p role="note" data-testid="alerta-da-mensagem" className="mt-2 flex items-start gap-2 rounded-[var(--radius-control)] bg-warning-soft px-2 py-1.5 text-ink">
          <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          {textoDoAlerta(m.alerta, tz)}
        </p>
      )}

      {aba === "pendentes" && (
        <div className="mt-2 flex flex-col gap-2">
          {m.reserva && (
            <div>
              <p className="text-ink" data-testid="reserva-da-mensagem">
                {textoDaReserva(m.reserva, tz)}
              </p>
              <ContagemDaReserva key={m.reserva.expiraEm} expiraEm={m.reserva.expiraEm} desvio={desvio} />
            </div>
          )}

          {minha && (
            <div className="flex flex-wrap gap-2">
              <Botao type="button" tamanho="sm" disabled={ocupada} onClick={() => aoResponder(minha, true)} data-testid="sim-enviei">
                Sim, enviei
              </Botao>
              <Botao type="button" variante="secundaria" tamanho="sm" disabled={ocupada} onClick={() => aoResponder(minha, false)} data-testid="ainda-nao">
                Ainda não
              </Botao>
              {/* Esta tela abriu: o mesmo link (um link nunca é barrado pelo
                  bloqueio de janelas). Depois de recarregar, o telefone não
                  está na tela: reabre pelo servidor, que substitui a própria
                  tentativa e confere de novo autorização e telefone. */}
              {link ? (
                <LinkBotao
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  variante="secundaria"
                  tamanho="sm"
                  data-testid="reabrir-whatsapp"
                >
                  <IconeWhatsapp size={14} />
                  Reabrir WhatsApp
                </LinkBotao>
              ) : (
                <Botao
                  type="button"
                  variante="secundaria"
                  tamanho="sm"
                  disabled={ocupada}
                  onClick={() => aoAbrir({ substituirTentativa: minha })}
                  data-testid="reabrir-whatsapp"
                >
                  <IconeWhatsapp size={14} />
                  Reabrir WhatsApp
                </Botao>
              )}
            </div>
          )}

          {!m.reserva && retorno?.tipo !== "minha_em_aberto" && retorno?.tipo !== "ciente" && (
            <div>
              <Botao type="button" variante="secundaria" tamanho="sm" disabled={ocupada} onClick={() => aoAbrir()} data-testid="abrir-no-whatsapp">
                <IconeWhatsapp size={14} />
                {ocupada ? "Abrindo…" : rotuloDeAbrir}
              </Botao>
            </div>
          )}

          {retorno?.tipo === "minha_em_aberto" && (
            <div className="rounded-[var(--radius-control)] bg-warning-soft p-2 text-ink" data-testid="minha-em-aberto">
              <p>{retorno.texto}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Botao type="button" tamanho="sm" disabled={ocupada} onClick={() => aoResponder(retorno.tentativaId, true)}>
                  Sim, enviei
                </Botao>
                <Botao type="button" variante="secundaria" tamanho="sm" disabled={ocupada} onClick={() => aoResponder(retorno.tentativaId, false)}>
                  Ainda não
                </Botao>
                <Botao
                  type="button"
                  variante="secundaria"
                  tamanho="sm"
                  disabled={ocupada}
                  onClick={() => aoAbrir({ substituirTentativa: retorno.tentativaId })}
                  data-testid="reabrir-whatsapp"
                >
                  <IconeWhatsapp size={14} />
                  Reabrir WhatsApp
                </Botao>
              </div>
            </div>
          )}

          {retorno?.tipo === "ciente" && (
            <div role="alert" className="rounded-[var(--radius-control)] bg-warning-soft p-2 text-ink" data-testid="alerta-aberta-antes">
              <p>{retorno.texto}</p>
              <div className="mt-2">
                <Botao
                  type="button"
                  variante="secundaria"
                  tamanho="sm"
                  disabled={ocupada}
                  onClick={() => aoAbrir({ cienteDaAberturaAnterior: true })}
                  data-testid="abrir-mesmo-assim"
                >
                  <IconeWhatsapp size={14} />
                  Verifiquei, reabrir WhatsApp
                </Botao>
              </div>
            </div>
          )}
        </div>
      )}

      {(retorno?.tipo === "aviso" || retorno?.tipo === "erro") && (
        <p role={retorno.tipo === "erro" ? "alert" : "status"} className={clsx("mt-2 text-sm", retorno.tipo === "erro" ? "text-danger" : "text-ink-soft")}>
          {retorno.texto}
        </p>
      )}
    </li>
  );
}
