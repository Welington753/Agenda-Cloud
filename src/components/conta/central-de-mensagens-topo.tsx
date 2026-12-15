"use client";

// Topo da central de mensagens (central-de-mensagens.tsx): o aviso curto com a
// explicação a um toque e as aberturas suas ainda sem resposta. Só desenha.
import { Botao } from "@/components/ui/button";
import { IconeWhatsapp } from "@/components/ui/icone-whatsapp";
import type { MinhaAbertura } from "@/lib/api/whatsapp-manual-api";
import { AVISO_DO_ENVIO, EXPLICACAO_DA_DECLARACAO, textoDaAbertura } from "@/lib/contato/central-de-mensagens";

/** "O envio é manual..." e, em "Por que confirmar?", o limite: o WhatsApp
 * não confirma envio nem recebimento. */
export function AvisoDaCentral() {
  return (
    <div className="min-w-0 text-sm" data-testid="aviso-da-declaracao">
      <p className="flex items-start gap-2 text-ink">
        <IconeWhatsapp size={16} className="mt-0.5 shrink-0 text-whatsapp" />
        {AVISO_DO_ENVIO}
      </p>
      <details className="mt-1 ml-6 text-xs text-ink-soft">
        <summary className="w-fit cursor-pointer rounded-[var(--radius-control)] py-1 font-medium text-ink-soft underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus">
          Por que confirmar?
        </summary>
        <p className="mt-1" data-testid="explicacao-da-declaracao">
          {EXPLICACAO_DA_DECLARACAO}
        </p>
      </details>
    </div>
  );
}

interface AberturasProps {
  avulsas: readonly MinhaAbertura[];
  tz: string | null;
  ocupada: string | null;
  aoResponder: (tarefaId: string, tentativaId: string, enviou: boolean) => void;
}

/** Aberturas suas sem resposta fora da lista (outra aba, expirada): a
 * pergunta "Enviou?" nunca se perde. */
export function AberturasSemResposta({ avulsas, tz, ocupada, aoResponder }: AberturasProps) {
  if (avulsas.length === 0) return null;
  return (
    <section aria-label="Aguardando sua resposta" data-testid="aberturas-sem-resposta" className="flex flex-col gap-2">
      {avulsas.map((a) => (
        <div key={a.tentativaId} className="rounded-[var(--radius-control)] bg-warning-soft p-3 text-sm text-ink">
          <p>{textoDaAbertura(a, tz)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Botao type="button" tamanho="sm" disabled={ocupada === a.tarefaId} onClick={() => aoResponder(a.tarefaId, a.tentativaId, true)}>
              Sim, enviei
            </Botao>
            <Botao
              type="button"
              variante="secundaria"
              tamanho="sm"
              disabled={ocupada === a.tarefaId}
              onClick={() => aoResponder(a.tarefaId, a.tentativaId, false)}
            >
              Ainda não
            </Botao>
          </div>
        </div>
      ))}
    </section>
  );
}
