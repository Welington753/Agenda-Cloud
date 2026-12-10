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
// - O resumo lista, por área, o que será concedido, com as permissões de
//   autorizar destacadas no topo. O cargo não concede nada.
// - Um item cuja dependência não pode ser liberada fica bloqueado, com o
//   motivo; o que ainda não se libera por esta tela aparece no fim da matriz,
//   bloqueado e explicado.
// - Três níveis (etapa 4): cancelar, estornar e alterar preço ficam
//   bloqueados, "somente com autorização" ou permitidos diretamente. A
//   conversão de um acesso antigo não oferece o nível do meio.
import { useId, useState } from "react";
import { Search } from "lucide-react";
import { Botao } from "@/components/ui/button";
import type { AcaoComAutorizacao, ItemDoCatalogoIndividual, ItemIndisponivelNaVersao, PermissaoIndividual } from "@/lib/equipe/contratos";
import {
  ROTULO_DO_NIVEL,
  alternarIndividual,
  ajustarAutorizacoes,
  autorizacoesConcedidas,
  definirNivel,
  exigidaPorIndividual,
  filtrarCatalogo,
  gruposDoCatalogo,
  liberarTodas,
  motivoDoBloqueio,
  nivelDaAcao,
  resumoIndividual,
  sugestoesPendentes,
  type NivelDaAcao,
} from "@/lib/equipe/permissoes-individuais";

const NIVEIS: readonly NivelDaAcao[] = ["BLOQUEADA", "AUTORIZACAO", "PERMITIDA"];

export function EditorIndividual({
  catalogo,
  indisponiveis,
  comProfissional,
  marcadas,
  comAutorizacao = [],
  permiteNiveis = true,
  aoMudar,
}: {
  catalogo: readonly ItemDoCatalogoIndividual[];
  indisponiveis: readonly ItemIndisponivelNaVersao[];
  comProfissional: boolean;
  marcadas: readonly PermissaoIndividual[];
  /** Ações em "somente com autorização". */
  comAutorizacao?: readonly AcaoComAutorizacao[];
  /** `false` na conversão: só bloqueada ou permitida. */
  permiteNiveis?: boolean;
  aoMudar: (novas: PermissaoIndividual[], comAutorizacao: AcaoComAutorizacao[]) => void;
}) {
  const prefixo = useId();
  const [busca, setBusca] = useState("");
  const visiveis = filtrarCatalogo(catalogo, busca);
  const grupos = gruposDoCatalogo(visiveis);
  const resumo = resumoIndividual(catalogo, marcadas, comAutorizacao);
  const sugestoes = sugestoesPendentes(catalogo, marcadas);
  const autorizar = autorizacoesConcedidas(catalogo, marcadas);
  /** Muda as permitidas e acerta as autorizações que dependiam delas. */
  const mudarMarcadas = (novas: PermissaoIndividual[]) => aoMudar(novas, ajustarAutorizacoes(catalogo, novas, comAutorizacao));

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
          onClick={() => mudarMarcadas(liberarTodas(catalogo, marcadas, comProfissional, comAutorizacao))}
        >
          Liberar todas as disponíveis
        </Botao>
        <Botao
          type="button"
          variante="fantasma"
          className="min-h-11"
          disabled={marcadas.length === 0 && comAutorizacao.length === 0}
          onClick={() => aoMudar([], [])}
        >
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
            const nivel = nivelDaAcao(item.permission, marcadas, comAutorizacao);
            const quemExige = marcada ? exigidaPorIndividual(catalogo, marcadas, item.permission, comAutorizacao) : [];
            const bloqueio = nivel !== "BLOQUEADA" ? null : motivoDoBloqueio(item, comProfissional, catalogo);
            const idDetalhe = `${prefixo}-${item.permission}-detalhe`;
            const inclui = item.requires.map((r) => catalogo.find((c) => c.permission === r)?.label.toLowerCase()).filter(Boolean);
            const tresNiveis = permiteNiveis && item.approvable === true;
            return (
              <div key={item.permission} className="py-1" data-testid={`individual-${item.permission}`}>
                {tresNiveis ? (
                  <div role="radiogroup" aria-label={item.label} aria-describedby={idDetalhe} className="space-y-1 pb-2 text-sm">
                    <p className="pt-2 text-ink">{item.label}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {NIVEIS.map((n) => (
                        <label key={n} className="flex min-h-11 items-center gap-2">
                          <input
                            type="radio"
                            className="size-5 shrink-0"
                            name={`${prefixo}-${item.permission}-nivel`}
                            checked={nivel === n}
                            disabled={nivel !== n && (quemExige.length > 0 || (n !== "BLOQUEADA" && !!bloqueio))}
                            onChange={() => {
                              const r = definirNivel(catalogo, marcadas, comAutorizacao, item.permission as AcaoComAutorizacao, n);
                              aoMudar(r.marcadas, r.comAutorizacao);
                            }}
                            data-testid={`nivel-${item.permission}-${n}`}
                          />
                          <span>{ROTULO_DO_NIVEL[n]}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : (
                  <label className="flex min-h-11 items-center gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      checked={marcada}
                      disabled={!!bloqueio || quemExige.length > 0}
                      aria-describedby={idDetalhe}
                      onChange={(e) => mudarMarcadas(alternarIndividual(catalogo, marcadas, item.permission, e.target.checked))}
                    />
                    <span className="min-w-0">{item.label}</span>
                  </label>
                )}
                <p id={idDetalhe} className={`text-xs text-ink-soft ${tresNiveis ? "" : "-mt-2 pl-8"}`}>
                  {item.detail}
                  {inclui.length > 0 && ` Inclui: ${inclui.join("; ")}.`}
                  {bloqueio && ` ${bloqueio}`}
                  {quemExige.length > 0 && ` Necessária para: ${quemExige.map((c) => c.label.toLowerCase()).join("; ")}.`}
                  {tresNiveis &&
                    nivel === "AUTORIZACAO" &&
                    " A cada operação, outra pessoa que pode autorizar confirma com a própria senha na tela de quem executa."}
                </p>
              </div>
            );
          })}
        </fieldset>
      ))}

      {/* O que ainda não se libera por esta tela fica à vista na própria
          matriz, bloqueado e explicado (some durante a busca). */}
      {indisponiveis.length > 0 && !busca.trim() && (
        <fieldset className="space-y-1" data-testid="individual-indisponiveis">
          <legend className="text-sm font-semibold text-ink">Ainda não disponível</legend>
          {indisponiveis.map((n) => (
            <div key={n.key} className="py-1" data-testid={`indisponivel-${n.key}`}>
              <label className="flex min-h-11 items-center gap-3 text-sm text-ink-soft">
                <input
                  type="checkbox"
                  className="size-5 shrink-0"
                  checked={false}
                  disabled
                  readOnly
                  aria-describedby={`${prefixo}-indisponivel-${n.key}`}
                />
                <span className="min-w-0">{n.label}</span>
              </label>
              <p id={`${prefixo}-indisponivel-${n.key}`} className="-mt-2 pl-8 text-xs text-ink-soft">
                {n.reason}
              </p>
            </div>
          ))}
        </fieldset>
      )}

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
        {autorizar.length > 0 && (
          <div className="mt-2 rounded-md border border-border-strong bg-card p-2" data-testid="resumo-autorizar">
            <p className="font-semibold text-ink">Pode autorizar operações de outras pessoas, com a própria senha:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-ink">
              {autorizar.map((c) => (
                <li key={c.permission}>{c.label}</li>
              ))}
            </ul>
          </div>
        )}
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

    </div>
  );
}
