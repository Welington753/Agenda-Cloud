"use client";

// Conteúdo do cartão "Mensagens automáticas pelo WhatsApp" (situação,
// avisos, botões e histórico). Só desenha: as regras ficam em
// lib/clientes/whatsapp-consentimento.ts e o estado em whatsapp-consentimento.tsx.
import { History } from "lucide-react";
import { Badge } from "@/components/ui/badge-base";
import { Botao } from "@/components/ui/button";
import type { ConsentimentoDoWhatsapp, RetiradaDoWhatsapp } from "@/lib/api/consumers-whatsapp-api";
import {
  AVISO_NUMERO_NOVO,
  apresentacaoDaSituacao,
  avisoDoEnvio,
  avisoDoNumeroCompartilhado,
  dataCurta,
  descricaoDoEvento,
} from "@/lib/clientes/whatsapp-consentimento";

export function ConteudoDoCartao({
  dados,
  aviso,
  numeroNovo,
  podeAceite,
  podeRetirada,
  aoAceite,
  aoRetomada,
  aoRetirada,
}: {
  dados: ConsentimentoDoWhatsapp;
  aviso: string | null;
  numeroNovo: boolean;
  podeAceite: boolean;
  podeRetirada: boolean;
  aoAceite: () => void;
  aoRetomada: (retirada: RetiradaDoWhatsapp) => void;
  aoRetirada: () => void;
}) {
  const { selo, cor, frase } = apresentacaoDaSituacao(dados);
  const compartilhado = avisoDoNumeroCompartilhado(dados.cadastrosComOMesmoNumero);
  const envio = avisoDoEnvio(dados);
  const comTelefone = dados.situacao !== "SEM_TELEFONE";
  const mostrarAceite = podeAceite && (dados.situacao === "SEM_REGISTRO" || dados.situacao === "RETIRADO");
  const mostrarRetirada = podeRetirada && (dados.situacao === "SEM_REGISTRO" || dados.situacao === "AUTORIZADO");

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
        {/* O selo não estica no celular, onde a linha vira coluna. */}
        <span className="self-start">
          <Badge cor={cor} data-testid="whatsapp-situacao">
            {selo}
          </Badge>
        </span>
        <p className="text-sm text-ink" data-testid="whatsapp-frase">
          {frase}
        </p>
      </div>

      {numeroNovo && (
        <p role="status" className="text-sm text-ink" data-testid="whatsapp-numero-novo">
          {AVISO_NUMERO_NOVO}
        </p>
      )}
      {compartilhado && (
        <p className="text-xs text-ink-soft" data-testid="whatsapp-compartilhado">
          {compartilhado}
        </p>
      )}
      {envio && comTelefone && (
        <p className="rounded-[var(--radius-control)] bg-paper-muted p-3 text-xs text-ink-soft" data-testid="whatsapp-envio-desligado">
          {envio}
        </p>
      )}
      {aviso && (
        <p role="status" className="text-sm text-ink" data-testid="whatsapp-aviso">
          {aviso}
        </p>
      )}

      {comTelefone && (mostrarAceite || mostrarRetirada) && (
        <div className="flex flex-col gap-2 sm:flex-row">
          {mostrarAceite && (
            <Botao
              type="button"
              className="w-full sm:w-auto"
              onClick={() =>
                dados.situacao === "RETIRADO" && dados.atual
                  ? aoRetomada({ id: dados.atual.id, desde: dados.atual.em, origem: dados.atual.origem })
                  : aoAceite()
              }
              data-testid="whatsapp-registrar-aceite"
            >
              {dados.situacao === "RETIRADO" ? "Registrar nova autorização" : "Registrar autorização"}
            </Botao>
          )}
          {mostrarRetirada && (
            <Botao type="button" variante="secundaria" className="w-full sm:w-auto" onClick={aoRetirada} data-testid="whatsapp-registrar-retirada">
              Registrar pedido para parar
            </Botao>
          )}
        </div>
      )}

      {dados.historico.length > 0 && (
        <details className="group rounded-[var(--radius-control)] border border-border" data-testid="whatsapp-historico">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium text-ink">
            <History size={14} aria-hidden="true" />
            Histórico de autorizações ({dados.totalNoHistorico})
          </summary>
          <ol className="space-y-2 border-t border-border p-3">
            {dados.historico.map((e) => {
              const { titulo, detalhe } = descricaoDoEvento(e);
              return (
                <li key={e.id} className="flex flex-col gap-0.5 text-sm sm:flex-row sm:gap-3" data-testid="whatsapp-evento">
                  <span className="shrink-0 text-ink-soft tabular-nums">{dataCurta(e.em)}</span>
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{titulo}</span>
                    <span className="text-ink-soft"> · {detalhe}</span>
                  </span>
                </li>
              );
            })}
          </ol>
          {dados.totalNoHistorico > dados.historico.length && (
            <p className="px-3 pb-3 text-xs text-ink-soft">Mostrando os {dados.historico.length} registros mais recentes.</p>
          )}
        </details>
      )}
    </div>
  );
}
