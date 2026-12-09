"use client";

// Modelo de acesso no formulário da Equipe (docs/plans/modelos-de-acesso.md):
// Gerente, Profissional, Recepcionista ou Personalizado. Escolher um modelo só
// PREENCHE uma sugestão na matriz, que continua inteira abaixo para o dono
// marcar ou desmarcar. Nada é gravado aqui; o modelo não é guardado no acesso
// e não muda o cargo. As regras ficam em src/lib/equipe/modelos-de-acesso.ts.
//
// - Na criação começa em Personalizado, sem nada marcado.
// - Na edição começa sem modelo: a matriz mostra exatamente o que está salvo.
// - Trocar de modelo sobre escolhas do dono (ajustes, ou as permissões salvas)
//   mostra o que entra, o que sai e os níveis que mudam, e só substitui com a
//   confirmação. "Manter minhas escolhas" não muda nada.
import { useEffect, useId, useRef, useState } from "react";
import { Botao } from "@/components/ui/button";
import type { ItemDoCatalogoIndividual, ModeloDeAcesso } from "@/lib/equipe/contratos";
import {
  DESCRICAO_PERSONALIZADO,
  PERSONALIZADO,
  aplicarModelo,
  diferencaDeSelecao,
  mesmaSelecao,
  precisaConfirmar,
  textoDaMudanca,
  type ItemNaoAplicado,
  type ModeloAplicado,
  type Selecao,
} from "@/lib/equipe/modelos-de-acesso";

interface Aplicado {
  chave: string;
  selecao: Selecao;
  naoAplicadas: ItemNaoAplicado[];
  comProfissional: boolean;
}

function ListaNaoAplicadas({ itens }: { itens: readonly ItemNaoAplicado[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-ink-soft">
      {itens.map((n) => (
        <li key={`${n.rotulo}-${n.comAutorizacao}`}>
          {n.rotulo}
          {n.comAutorizacao ? " (somente com autorização)" : ""}: {n.motivo}
        </li>
      ))}
    </ul>
  );
}

export function SeletorDeModelo({
  modelos,
  catalogo,
  comProfissional,
  atual,
  edicao = false,
  aoAplicar,
}: {
  modelos: readonly ModeloDeAcesso[];
  catalogo: readonly ItemDoCatalogoIndividual[];
  comProfissional: boolean;
  /** O que está escolhido agora no formulário (já ajustado ao profissional). */
  atual: Selecao;
  /** Edição de um acesso salvo: começa sem modelo. */
  edicao?: boolean;
  aoAplicar: (selecao: Selecao) => void;
}) {
  const prefixo = useId();
  const [escolha, setEscolha] = useState<string | null>(edicao ? null : PERSONALIZADO);
  const [aplicado, setAplicado] = useState<Aplicado | null>(null);
  const [pendente, setPendente] = useState<{ modelo: ModeloDeAcesso; proposta: ModeloAplicado } | null>(null);
  const tituloDoPendente = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (pendente) tituloDoPendente.current?.focus();
  }, [pendente]);

  function aplicar(modelo: ModeloDeAcesso, proposta: ModeloAplicado) {
    const selecao = { marcadas: proposta.marcadas, comAutorizacao: proposta.comAutorizacao };
    aoAplicar(selecao);
    setEscolha(modelo.key);
    setAplicado({ chave: modelo.key, selecao, naoAplicadas: proposta.naoAplicadas, comProfissional });
    setPendente(null);
  }

  function escolher(chave: string) {
    if (chave === PERSONALIZADO) {
      // Personalizado não sugere nada: as marcações ficam como estão.
      setEscolha(PERSONALIZADO);
      setPendente(null);
      return;
    }
    const modelo = modelos.find((m) => m.key === chave);
    if (!modelo) return;
    const proposta = aplicarModelo(catalogo, modelo, comProfissional);
    if (precisaConfirmar(atual, aplicado?.selecao ?? null, proposta)) setPendente({ modelo, proposta });
    else aplicar(modelo, proposta);
  }

  const modeloEscolhido = modelos.find((m) => m.key === escolha);
  const ajustado = !!modeloEscolhido && aplicado?.chave === escolha && !mesmaSelecao(atual, aplicado.selecao);
  const profissionalMudou = !!modeloEscolhido && aplicado?.chave === escolha && aplicado.comProfissional !== comProfissional;
  const diferenca = pendente ? diferencaDeSelecao(catalogo, atual, pendente.proposta) : null;
  const opcoes = [
    ...modelos.map((m) => ({ chave: m.key, rotulo: m.label, descricao: m.description })),
    { chave: PERSONALIZADO, rotulo: "Personalizado", descricao: DESCRICAO_PERSONALIZADO },
  ];

  return (
    <div className="space-y-3" data-testid="seletor-de-modelo">
      <fieldset className="space-y-2" aria-describedby={`${prefixo}-regra`}>
        <legend className="text-sm font-semibold text-ink">Modelo de acesso (opcional)</legend>
        <p id={`${prefixo}-regra`} className="text-xs text-ink-soft">
          O modelo só preenche uma sugestão: todas as permissões continuam abaixo para você marcar ou desmarcar, e vale o
          que estiver marcado ao salvar. O modelo não fica guardado no acesso e não muda o cargo.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {opcoes.map((o) => (
            <label
              key={o.chave}
              className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm has-[:checked]:border-border-strong has-[:checked]:bg-paper-muted"
              data-testid={`modelo-${o.chave}`}
            >
              <input
                type="radio"
                className="mt-0.5 size-5 shrink-0"
                name={`${prefixo}-modelo`}
                checked={escolha === o.chave}
                onChange={() => escolher(o.chave)}
                aria-describedby={`${prefixo}-${o.chave}-descricao`}
              />
              <span className="min-w-0">
                <span className="block font-medium text-ink">{o.rotulo}</span>
                <span id={`${prefixo}-${o.chave}-descricao`} className="block text-xs text-ink-soft">
                  {o.descricao}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div aria-live="polite" className="space-y-2 text-sm">
        {escolha === null && (
          <p className="text-ink-soft" data-testid="modelo-salvo">
            Mostrando exatamente as permissões salvas deste acesso. Escolher um modelo só muda a seleção abaixo; nada é
            gravado antes de salvar.
          </p>
        )}
        {modeloEscolhido && aplicado?.chave === escolha && !pendente && (
          <div className="space-y-1" data-testid="modelo-aplicado">
            <p className="text-ink">
              {ajustado
                ? `Você ajustou a sugestão do modelo ${modeloEscolhido.label}. Vale o que está marcado abaixo.`
                : `Sugestão do modelo ${modeloEscolhido.label} aplicada abaixo. Confira antes de salvar.`}
            </p>
            {aplicado.naoAplicadas.length > 0 && (
              <div data-testid="modelo-nao-aplicadas">
                <p className="text-ink">Sugeridas pelo modelo, mas não aplicadas:</p>
                <ListaNaoAplicadas itens={aplicado.naoAplicadas} />
              </div>
            )}
            {profissionalMudou && (
              <p className="text-ink-soft">
                O profissional ligado mudou depois de aplicar o modelo.{" "}
                <button type="button" className="min-h-11 font-medium text-ink underline" onClick={() => escolher(modeloEscolhido.key)}>
                  Aplicar a sugestão de novo
                </button>
              </p>
            )}
          </div>
        )}
      </div>

      {pendente && diferenca && (
        <div role="group" aria-labelledby={`${prefixo}-pendente`} className="space-y-2 rounded-lg border border-border-strong p-3 text-sm" data-testid="confirmar-modelo">
          <p id={`${prefixo}-pendente`} ref={tituloDoPendente} tabIndex={-1} className="font-semibold text-ink">
            Trocar suas escolhas pela sugestão do modelo {pendente.modelo.label}?
          </p>
          <p className="text-ink-soft">Nada é gravado agora: depois de trocar, você ainda confere e salva.</p>
          {diferenca.entram.length > 0 && <p className="text-ink">Passa a poder: {diferenca.entram.join("; ").toLowerCase()}.</p>}
          {diferenca.saem.length > 0 && <p className="text-ink">Deixa de poder: {diferenca.saem.join("; ").toLowerCase()}.</p>}
          {diferenca.niveis.length > 0 && (
            <div>
              <p className="text-ink">Muda o nível:</p>
              <ul className="list-disc space-y-1 pl-5 text-ink">
                {diferenca.niveis.map((m) => (
                  <li key={m.permissao}>{textoDaMudanca(m)}</li>
                ))}
              </ul>
            </div>
          )}
          {pendente.proposta.naoAplicadas.length > 0 && (
            <div>
              <p className="text-ink">O modelo sugere também, mas não será aplicado:</p>
              <ListaNaoAplicadas itens={pendente.proposta.naoAplicadas} />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Botao type="button" className="min-h-11" onClick={() => aplicar(pendente.modelo, pendente.proposta)}>
              Trocar pela sugestão
            </Botao>
            <Botao type="button" variante="secundaria" className="min-h-11" onClick={() => setPendente(null)}>
              Manter minhas escolhas
            </Botao>
          </div>
        </div>
      )}
    </div>
  );
}
