"use client";

// Conteúdo do cartão "Confirmações e lembretes pelo WhatsApp": situação,
// data, canal e responsável em campos separados, avisos curtos, botões e
// histórico. Só desenha: as regras ficam em lib/clientes/whatsapp-consentimento.ts
// e o estado em whatsapp-consentimento.tsx.
import { History, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge-base";
import { Botao } from "@/components/ui/button";
import type { ConsentimentoDoWhatsapp, RetiradaDoWhatsapp } from "@/lib/api/consumers-whatsapp-api";
import {
  AVISO_NUMERO_NOVO,
  apresentacaoDaSituacao,
  avisoDoEnvio,
  avisoDoNumeroCompartilhado,
  dataEHora,
  descricaoDoEvento,
} from "@/lib/clientes/whatsapp-consentimento";

function Campo({ rotulo, testId, children, largo }: { rotulo: string; testId: string; children: React.ReactNode; largo?: boolean }) {
  return (
    <div className={largo ? "col-span-2 min-w-0 sm:col-span-1" : "min-w-0"}>
      <dt className="text-xs text-ink-soft">{rotulo}</dt>
      <dd className="mt-1 text-sm font-medium break-words text-ink" data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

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
  const { selo, cor, detalhes, observacao } = apresentacaoDaSituacao(dados, dados.fusoHorario);
  const compartilhado = avisoDoNumeroCompartilhado(dados.cadastrosComOMesmoNumero);
  const envio = avisoDoEnvio(dados);
  const comTelefone = dados.situacao !== "SEM_TELEFONE";
  const mostrarAceite = podeAceite && (dados.situacao === "SEM_REGISTRO" || dados.situacao === "RETIRADO");
  const mostrarRetirada = podeRetirada && (dados.situacao === "SEM_REGISTRO" || dados.situacao === "AUTORIZADO");

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <dt className="text-xs text-ink-soft">Situação</dt>
          <dd className="mt-1">
            <Badge cor={cor} data-testid="whatsapp-situacao">
              {selo}
            </Badge>
          </dd>
        </div>
        {detalhes && (
          <>
            <Campo rotulo="Data" testId="whatsapp-data">
              <span className="tabular-nums">{detalhes.data}</span>
            </Campo>
            <Campo rotulo="Canal" testId="whatsapp-canal">
              {detalhes.canal}
            </Campo>
            <Campo rotulo="Responsável pelo registro" testId="whatsapp-responsavel" largo>
              {detalhes.responsavel}
            </Campo>
          </>
        )}
      </dl>

      {observacao && (
        <p className="text-sm text-ink-soft" data-testid="whatsapp-observacao">
          {observacao}
        </p>
      )}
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
      {aviso && (
        <p role="status" className="text-sm font-medium text-ink" data-testid="whatsapp-aviso">
          {aviso}
        </p>
      )}

      {comTelefone && (mostrarAceite || mostrarRetirada) && (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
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
              Registrar retirada de autorização
            </Botao>
          )}
        </div>
      )}

      {dados.historico.length > 0 && (
        <details className="rounded-[var(--radius-control)] border border-border" data-testid="whatsapp-historico">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium text-ink">
            <History size={14} aria-hidden="true" />
            Histórico ({dados.totalNoHistorico})
          </summary>
          <ol className="divide-y divide-border border-t border-border">
            {dados.historico.map((e) => {
              const { titulo, canal, responsavel } = descricaoDoEvento(e);
              return (
                <li key={e.id} className="grid grid-cols-[auto_1fr] gap-x-3 px-3 py-2.5 text-sm" data-testid="whatsapp-evento">
                  <span className="text-ink-soft tabular-nums">{dataEHora(e.em, dados.fusoHorario)}</span>
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{titulo}</span>
                    <span className="block text-xs text-ink-soft">
                      {canal} · {responsavel}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
          {dados.totalNoHistorico > dados.historico.length && (
            <p className="border-t border-border px-3 py-2 text-xs text-ink-soft">Mostrando os {dados.historico.length} registros mais recentes.</p>
          )}
        </details>
      )}

      {envio && comTelefone && (
        <p className="flex items-start gap-2 text-xs text-ink-soft" data-testid="whatsapp-envio-desligado">
          <Info size={14} aria-hidden="true" className="mt-px shrink-0" />
          {envio}
        </p>
      )}
    </div>
  );
}
