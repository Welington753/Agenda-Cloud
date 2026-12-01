"use client";

// Painel de autorização pontual (docs/plans/permissoes-individuais.md, etapa
// 4), dentro da janela da operação. Mostra o que será feito, deixa escolher
// quem autoriza (a lista vem do servidor: outras pessoas daqui que podem
// autorizar) e recebe a senha dessa pessoa. A senha só vive neste campo até a
// operação ser enviada; quem chama limpa depois de cada tentativa.
import { useId } from "react";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import { ROTULO_DA_ACAO, caminhoDosAutorizadores, ehListaDeAutorizadores, type AcaoAutorizavel } from "@/lib/conta/autorizacao";

const CAMPO =
  "mt-1 min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-card px-3 text-sm text-ink";

export interface EscolhaDeAutorizacao {
  autorizador: string;
  senha: string;
}

export function AutorizacaoPontual({
  tenantId,
  acao,
  detalhes,
  escolha,
  aoMudar,
  desabilitado = false,
}: {
  tenantId: string;
  acao: AcaoAutorizavel;
  /** Linhas do que será feito: valor, registro e quem executa. */
  detalhes: { rotulo: string; valor: string }[];
  escolha: EscolhaDeAutorizacao;
  aoMudar: (e: EscolhaDeAutorizacao) => void;
  desabilitado?: boolean;
}) {
  const id = useId();
  const { estado } = useLeituraPlataforma(caminhoDosAutorizadores(tenantId, acao), ehListaDeAutorizadores);
  const autorizadores = estado.status === "pronto" ? estado.dados.approvers : [];

  return (
    <div className="space-y-3 rounded-lg border border-border bg-paper-muted p-3 text-sm" data-testid="autorizacao-pontual">
      <p className="font-semibold text-ink">Esta operação precisa da autorização de outra pessoa</p>
      <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[auto_1fr]" data-testid="resumo-da-autorizacao">
        <dt className="text-ink-soft">Ação</dt>
        <dd className="min-w-0 break-words text-ink">{ROTULO_DA_ACAO[acao]}</dd>
        {detalhes.map((d) => (
          <div key={d.rotulo} className="contents">
            <dt className="text-ink-soft">{d.rotulo}</dt>
            <dd className="min-w-0 break-words text-ink">{d.valor}</dd>
          </div>
        ))}
      </dl>
      {estado.status === "carregando" && <p className="text-ink-soft">Carregando quem pode autorizar...</p>}
      {estado.status === "erro" && (
        <p role="alert" className="text-ink">
          Não foi possível carregar quem pode autorizar. Feche e abra de novo.
        </p>
      )}
      {estado.status === "pronto" && autorizadores.length === 0 && (
        <p className="text-ink" data-testid="sem-autorizadores">
          Ninguém neste estabelecimento pode autorizar esta operação agora. Fale com o responsável.
        </p>
      )}
      {autorizadores.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 font-medium" htmlFor={`${id}-quem`}>
            Quem autoriza
            <select
              id={`${id}-quem`}
              className={CAMPO}
              value={escolha.autorizador}
              disabled={desabilitado}
              onChange={(e) => aoMudar({ ...escolha, autorizador: e.target.value })}
              data-testid="autorizador"
            >
              <option value="">Escolha</option>
              {autorizadores.map((a) => (
                <option key={a.membershipId} value={a.membershipId}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0 font-medium" htmlFor={`${id}-senha`}>
            Senha de quem autoriza
            <input
              id={`${id}-senha`}
              type="password"
              autoComplete="off"
              className={CAMPO}
              value={escolha.senha}
              disabled={desabilitado}
              onChange={(e) => aoMudar({ ...escolha, senha: e.target.value })}
              data-testid="senha-do-autorizador"
            />
          </label>
        </div>
      )}
      <p className="text-xs text-ink-soft">
        A pessoa digita a própria senha aqui. Ela vale só para esta operação: não fica guardada e não abre o acesso dessa pessoa
        neste aparelho.
      </p>
    </div>
  );
}
