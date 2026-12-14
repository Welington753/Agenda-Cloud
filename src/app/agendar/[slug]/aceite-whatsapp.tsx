"use client";

// Caixa opcional de "Seus dados": autorização para confirmação e lembretes
// pelo WhatsApp (T1 do plano da etapa 2). Começa desmarcada; só a pessoa
// marca. Enquanto o envio automático estiver desligado, a nota não promete
// mensagem nenhuma (textos em lib/agendamento-publico/fluxo-publico.ts).
import { useId } from "react";
import { notaDoAceitePublico, textoDoAceitePublico } from "@/lib/agendamento-publico/fluxo-publico";

export function AceiteWhatsapp({
  marcado,
  estabelecimento,
  aoMudar,
}: {
  marcado: boolean;
  estabelecimento: string;
  aoMudar: (v: boolean) => void;
}) {
  const idNota = useId();
  return (
    <label
      className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[var(--radius-control)] border border-border bg-paper p-3 text-sm"
      data-testid="aceite-whatsapp"
    >
      <input
        type="checkbox"
        checked={marcado}
        onChange={(e) => aoMudar(e.target.checked)}
        aria-describedby={idNota}
        className="mt-0.5 size-5 shrink-0 accent-[color:var(--color-accent)]"
        data-testid="aceite-whatsapp-caixa"
      />
      <span className="space-y-1.5">
        <span className="block text-ink">{textoDoAceitePublico(estabelecimento)}</span>
        <span id={idNota} className="block text-xs text-ink-soft" data-testid="aceite-whatsapp-nota">
          {notaDoAceitePublico(estabelecimento)}
        </span>
      </span>
    </label>
  );
}
