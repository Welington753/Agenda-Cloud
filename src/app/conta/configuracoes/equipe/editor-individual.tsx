"use client";

// Matriz das PERMISSÕES INDIVIDUAIS de um acesso (docs/plans/permissoes-individuais.md,
// etapa 3, bloco 3). O catálogo, o que este dono pode conceder e as
// dependências vêm do servidor, que confere tudo de novo ao gravar; esta tela
// só ajuda o dono a montar o conjunto e a ver exatamente o que concede.
//
// - Busca por rótulo, explicação ou área.
// - Marcar traz as dependências técnicas; um item exigido por outro marcado
//   não sai sozinho (a tela diz qual o exige).
// - "Costuma vir junto" é só sugestão: nunca é marcada sozinha.
// - "Liberar todas as disponíveis" marca o que este dono pode conceder agora.
// - O resumo lista, por área, o que será concedido. O cargo não concede nada.
import { useId, useState } from "react";
import { Search } from "lucide-react";
import { Botao } from "@/components/ui/button";
import type { ItemDoCatalogoIndividual, ItemIndisponivelNaVersao, PermissaoIndividual } from "@/lib/equipe/contratos";
import {
  alternarIndividual,
  exigidaPorIndividual,
  filtrarCatalogo,
  gruposDoCatalogo,
  liberarTodas,
  motivoDoBloqueio,
  resumoIndividual,
  sugestoesPendentes,
} from "@/lib/equipe/permissoes-individuais";

export function EditorIndividual({
  catalogo,
  indisponiveis,
  comProfissional,
  marcadas,
  aoMudar,
}: {
  catalogo: readonly ItemDoCatalogoIndividual[];
  indisponiveis: readonly ItemIndisponivelNaVersao[];
  comProfissional: boolean;
  marcadas: readonly PermissaoIndividual[];
  aoMudar: (novas: PermissaoIndividual[]) => void;
}) {
  const prefixo = useId();
  const [busca, setBusca] = useState("");
  const visiveis = filtrarCatalogo(catalogo, busca);
  const grupos = gruposDoCatalogo(visiveis);
  const resumo = resumoIndividual(catalogo, marcadas);
  const sugestoes = sugestoesPendentes(catalogo, marcadas);

  return (
    <div className="space-y-4" data-testid="editor-individual">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-sm font-medium">
          Buscar permissão
          <span className="relative mt-1 block">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" />
            <input
              type="search"
              className="min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-card pl-9 pr-3 text-sm"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Ex.: vendas, estoque, agenda"
              data-testid="busca-permissao"
            />
          </span>
        </label>
        <Botao
          type="button"
          variante="secundaria"
          className="min-h-11"
          onClick={() => aoMudar(liberarTodas(catalogo, marcadas, comProfissional))}
        >
          Liberar todas as disponíveis
        </Botao>
        <Botao type="button" variante="fantasma" className="min-h-11" disabled={marcadas.length === 0} onClick={() => aoMudar([])}>
          Desmarcar todas
        </Botao>
      </div>
      <p className="text-xs text-ink-soft">
        Sempre, para qualquer acesso: Perfil e segurança e Aparência. O cargo é só um nome: não libera nada.
      </p>

      {grupos.length === 0 && <p className="text-sm text-ink-soft">Nenhuma permissão com esse termo.</p>}
      {grupos.map((grupo) => (
        <fieldset key={grupo.area} className="space-y-1" data-testid={`individual-area-${grupo.area}`}>
          <legend className="text-sm font-semibold text-ink">{grupo.rotulo}</legend>
          {grupo.area === "AGENDA" && (
            <p className="text-xs text-ink-soft">Todos os profissionais do estabelecimento, não só a própria agenda.</p>
          )}
          {grupo.area === "AGENDA_PROPRIA" && !comProfissional && (
            <p className="text-xs text-ink-soft">Ligue um profissional da Agenda a este acesso para liberar estes itens.</p>
          )}
          {grupo.itens.map((item) => {
            const marcada = marcadas.includes(item.permission);
            const quemExige = marcada ? exigidaPorIndividual(catalogo, marcadas, item.permission) : [];
            const bloqueio = marcada ? null : motivoDoBloqueio(item, comProfissional);
            const idDetalhe = `${prefixo}-${item.permission}-detalhe`;
            const inclui = item.requires.map((r) => catalogo.find((c) => c.permission === r)?.label.toLowerCase()).filter(Boolean);
            return (
              <div key={item.permission} className="py-1" data-testid={`individual-${item.permission}`}>
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={marcada}
                    disabled={!!bloqueio || quemExige.length > 0}
                    aria-describedby={idDetalhe}
                    onChange={(e) => aoMudar(alternarIndividual(catalogo, marcadas, item.permission, e.target.checked))}
                  />
                  <span className="min-w-0">{item.label}</span>
                </label>
                <p id={idDetalhe} className="-mt-2 pl-8 text-xs text-ink-soft">
                  {item.detail}
                  {inclui.length > 0 && ` Inclui: ${inclui.join("; ")}.`}
                  {bloqueio && ` ${bloqueio}`}
                  {quemExige.length > 0 && ` Necessária para: ${quemExige.map((c) => c.label.toLowerCase()).join("; ")}.`}
                </p>
              </div>
            );
          })}
        </fieldset>
      ))}

      {sugestoes.length > 0 && (
        <div className="space-y-1 rounded-lg border border-border p-3 text-sm" data-testid="sugestoes-individuais">
          <p className="font-semibold text-ink">Costuma vir junto</p>
          <ul className="space-y-1">
            {sugestoes.map(({ item, sugeridas }) => (
              <li key={item.permission} className="text-ink-soft">
                Com “{item.label.toLowerCase()}”, muita gente libera também: {sugeridas.map((s) => s.label.toLowerCase()).join("; ")}.
                Não é obrigatório.
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-lg border border-border bg-paper-muted p-3 text-sm" data-testid="resumo-individual" aria-live="polite">
        <p className="font-semibold text-ink">O que será concedido</p>
        {resumo.length === 0 ? (
          <p className="mt-1 text-ink-soft">Nenhuma permissão: só Perfil e segurança e Aparência.</p>
        ) : (
          <ul className="mt-1 list-disc space-y-1 pl-5 text-ink">
            {resumo.map((linha) => (
              <li key={linha}>{linha}</li>
            ))}
          </ul>
        )}
      </div>

      {indisponiveis.length > 0 && (
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium text-ink">O que ainda não pode ser liberado</summary>
          <ul className="list-disc space-y-1 pl-5 text-ink-soft">
            {indisponiveis.map((n) => (
              <li key={n.key}>
                {n.label}: {n.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
