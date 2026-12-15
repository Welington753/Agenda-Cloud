"use client";

// Caixa opcional de "Seus dados": autorização para confirmações e lembretes
// pelo WhatsApp (T1 do plano da etapa 2). Começa desmarcada; só a pessoa
// marca. Enquanto o envio automático estiver desligado, o aviso não promete
// mensagem nenhuma (textos em lib/agendamento-publico/fluxo-publico.ts).
import { useId } from "react";
import { Info } from "lucide-react";
import {
  AVISO_DO_ACEITE_PUBLICO,
  TEXTO_DO_ACEITE_PUBLICO,
  complementoDoAceitePublico,
} from "@/lib/agendamento-publico/fluxo-publico";

export function AceiteWhatsapp({
  marcado,
  estabelecimento,
  aoMudar,
}: {
  marcado: boolean;
  estabelecimento: string;
  aoMudar: (v: boolean) => void;
}) {
  const idComplemento = useId();
  const idAviso = useId();
  return (
    <div className="space-y-2 rounded-[var(--radius-control)] border border-border bg-paper p-3" data-testid="aceite-whatsapp">
      <label className="flex min-h-11 cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={marcado}
          onChange={(e) => aoMudar(e.target.checked)}
          aria-describedby={`${idComplemento} ${idAviso}`}
          className="mt-0.5 size-5 shrink-0 accent-[color:var(--color-accent)]"
          data-testid="aceite-whatsapp-caixa"
        />
        <span className="space-y-1">
          <span className="block text-sm font-medium text-ink">{TEXTO_DO_ACEITE_PUBLICO}</span>
          <span id={idComplemento} className="block text-xs text-ink-soft" data-testid="aceite-whatsapp-complemento">
            {complementoDoAceitePublico(estabelecimento)}
          </span>
        </span>
      </label>
      <p id={idAviso} className="flex items-start gap-2 pl-8 text-xs text-ink-soft" data-testid="aceite-whatsapp-nota">
        <Info size={14} aria-hidden="true" className="mt-px shrink-0" />
        {AVISO_DO_ACEITE_PUBLICO}
      </p>
    </div>
  );
}
