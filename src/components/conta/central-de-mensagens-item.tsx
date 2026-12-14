"use client";

// Uma mensagem da central (central-de-mensagens.tsx). Só desenha: as ações
// sobem para a central, que fala com o servidor.
import clsx from "clsx";
import { AlertTriangle, MessageCircle } from "lucide-react";
import { Botao } from "@/components/ui/button";
import type { MensagemDaCentral, OpcoesDaAbertura } from "@/lib/api/whatsapp-manual-api";
import {
  ROTULO_DO_TIPO,
  textoDaDeclaracao,
  textoDaProxima,
  textoDaReserva,
  textoDaVencida,
  textoDoAlerta,
  textoDoAtendimento,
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
  link: string | null;
  aoAbrir: (opcoes?: OpcoesDaAbertura) => void;
  aoResponder: (tentativaId: string, enviou: boolean) => void;
}

export function ItemDaCentral({ m, aba, tz, ocupada, retorno, link, aoAbrir, aoResponder }: ItemProps) {
  const minha = m.reserva?.minha && m.reserva.tentativaId ? m.reserva.tentativaId : null;
  return (
    <li className="rounded-[var(--radius-control)] border border-border bg-paper p-3 text-sm" data-testid="mensagem-da-central">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-semibold text-ink">{m.cliente || "Cliente"}</span>
        <span className="text-xs text-ink-soft">{ROTULO_DO_TIPO[m.tipo]}</span>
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
          {m.reserva && <p className="text-ink" data-testid="reserva-da-mensagem">{textoDaReserva(m.reserva, tz)}</p>}

          {minha && (
            <div className="flex flex-wrap gap-2">
              <Botao type="button" tamanho="sm" disabled={ocupada} onClick={() => aoResponder(minha, true)} data-testid="sim-enviei">
                Sim, enviei
              </Botao>
              <Botao type="button" variante="secundaria" tamanho="sm" disabled={ocupada} onClick={() => aoResponder(minha, false)} data-testid="ainda-nao">
                Ainda não
              </Botao>
              {link && (
                <a href={link} target="_blank" rel="noopener noreferrer" className="self-center text-sm font-medium text-ink underline" data-testid="link-whatsapp">
                  Abrir no WhatsApp
                </a>
              )}
            </div>
          )}

          {!m.reserva && retorno?.tipo !== "minha_em_aberto" && retorno?.tipo !== "ciente" && (
            <div>
              <Botao type="button" tamanho="sm" disabled={ocupada} onClick={() => aoAbrir()} data-testid="abrir-no-whatsapp">
                <MessageCircle size={14} aria-hidden="true" />
                {ocupada ? "Abrindo…" : "Abrir no WhatsApp"}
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
                <Botao type="button" variante="fantasma" tamanho="sm" disabled={ocupada} onClick={() => aoAbrir({ substituirTentativa: retorno.tentativaId })}>
                  Abrir de novo
                </Botao>
              </div>
            </div>
          )}

          {retorno?.tipo === "ciente" && (
            <div role="alert" className="rounded-[var(--radius-control)] bg-warning-soft p-2 text-ink" data-testid="alerta-aberta-antes">
              <p>{retorno.texto}</p>
              <div className="mt-2">
                <Botao type="button" tamanho="sm" disabled={ocupada} onClick={() => aoAbrir({ cienteDaAberturaAnterior: true })} data-testid="abrir-mesmo-assim">
                  Verifiquei, abrir no WhatsApp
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
