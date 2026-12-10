"use client";

// Configurações → Controle de caixa (só o dono; docs/plans/permissoes-individuais.md,
// seção 4.1). Mostra o estado do controle e, com o adicional Vendas, a
// ativação: a lista de quem recebe ou estorna hoje e, para cada pessoa, sem
// nada pré-marcado, operar o próprio caixa ou deixar de receber e estornar.
// Resumo antes de confirmar; a confirmação pede a senha recente do dono.
//
// Quem recusa tudo é o servidor (`RECURSO_NAO_CONTRATADO`,
// `ATIVACAO_INCOMPLETA`, `EQUIPE_ALTERADA`). `activationReleased` falso e
// `ATIVACAO_INDISPONIVEL` só vêm das APIs até 3de1cdf, que tinham uma liberação
// à parte: ficam para o caso de um retorno da API.
import { useRef, useState } from "react";
import { useRealAuth } from "@/lib/auth/real-auth-context";
import { PaginaConta } from "@/components/conta/pagina-conta";
import { ReautenticacaoProvider, useAcaoSensivel } from "@/components/administracao/reautenticacao";
import { Botao } from "@/components/ui/button";
import { Cartao, CartaoCorpo } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import { acaoAdministrativa, novaChaveDeFormulario } from "@/lib/administracao/api-contas";
import {
  caminhoAtivar,
  caminhoControle,
  caminhoDesativar,
  caminhoPreviaDaAtivacao,
  ehEstadoDoControle,
  ehPreviaDaAtivacao,
  type NivelDaSangria,
  type PessoaDaAtivacao,
} from "@/lib/api/caixa-api";
import {
  TEXTO_CONTROLE_OBRIGATORIO,
  escolhasDoCorpo,
  mensagemDoCaixa,
  oQueRecebe,
  pendentesDaAtivacao,
  podeOferecerDesativacao,
  resumoDaAtivacao,
  textoDoControleDesativado,
  type EscolhaNaTela,
} from "@/lib/caixa/caixa";
import { quando } from "@/components/caixa/resumo-do-caixa";
import { AvisoCaixaObrigatorio } from "@/components/caixa/aviso-caixa-obrigatorio";
import { ROTA_CONFIGURACOES } from "@/lib/conta/rotas";

export default function ControleDeCaixaPage() {
  const { estado: sessao, recarregar: recarregarSessao } = useRealAuth();
  const tenantId = sessao.status === "autenticado" ? sessao.tenantIdAtivo : null;
  const { estado, recarregar } = useLeituraPlataforma(tenantId ? caminhoControle(tenantId) : null, ehEstadoDoControle);
  if (!tenantId) return null;
  const mudou = () => {
    recarregar();
    recarregarSessao();
  };

  return (
    <ReautenticacaoProvider>
      <PaginaConta
        titulo="Controle de caixa"
        descricao="Com o controle ativo, cada pessoa opera o próprio caixa e recebimentos e estornos entram no caixa aberto de quem executa."
        voltar={{ href: ROTA_CONFIGURACOES, rotulo: "Configurações" }}
      >
        {estado.status === "carregando" && <p className="text-sm text-ink-soft">Carregando...</p>}
        {estado.status === "erro" && (
          <p role="alert" className="text-sm text-ink">
            {estado.motivo === "permissao" ? "Só o dono do estabelecimento usa esta tela." : "Não foi possível carregar o controle de caixa."}
          </p>
        )}
        {estado.status === "pronto" && (
          <div className="space-y-4">
            <AvisoCaixaObrigatorio tela="configuracoes-caixa" donoComPdv={estado.dados.addonContracted} controleAtivo={estado.dados.enabled} />
            <Cartao>
              <CartaoCorpo className="space-y-2" data-testid="estado-do-controle">
                <p className="text-sm text-ink">
                  {estado.dados.enabled
                    ? `Ativo desde ${estado.dados.enabledAt ? quando(estado.dados.enabledAt) : ""}${estado.dados.enabledBy ? `, por ${estado.dados.enabledBy.name}` : ""}.`
                    : textoDoControleDesativado(estado.dados.pdvCashRequired)}
                </p>
                {estado.dados.enabled && estado.dados.openSessions.length > 0 && (
                  <p className="text-sm text-ink-soft">
                    Abertos agora: {estado.dados.openSessions.map((s) => `${s.operator.name} (nº ${s.number})`).join(", ")}.
                  </p>
                )}
              </CartaoCorpo>
            </Cartao>
            {podeOferecerDesativacao(estado.dados) ? (
              <Desativar tenantId={tenantId} abertos={estado.dados.openSessions.length} aoMudar={mudou} />
            ) : estado.dados.enabled ? (
              <p className="rounded-lg border border-border bg-paper-muted p-3 text-sm text-ink" data-testid="controle-obrigatorio">
                {TEXTO_CONTROLE_OBRIGATORIO}
              </p>
            ) : !estado.dados.activationReleased ? (
              <p className="rounded-lg border border-border bg-paper-muted p-3 text-sm text-ink" data-testid="ativacao-indisponivel">
                A ativação do controle de caixa ainda não foi liberada para os estabelecimentos. Nada muda até lá.
              </p>
            ) : !estado.dados.addonContracted ? (
              <p className="rounded-lg border border-border bg-paper-muted p-3 text-sm text-ink">O controle de caixa faz parte do adicional Vendas, que este estabelecimento não contratou.</p>
            ) : (
              <Ativacao tenantId={tenantId} aoAtivar={mudou} />
            )}
          </div>
        )}
      </PaginaConta>
    </ReautenticacaoProvider>
  );
}

function Ativacao({ tenantId, aoAtivar }: { tenantId: string; aoAtivar: () => void }) {
  const { estado, recarregar } = useLeituraPlataforma(caminhoPreviaDaAtivacao(tenantId), ehPreviaDaAtivacao);
  const [escolhas, setEscolhas] = useState<Record<string, EscolhaNaTela>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const chave = useRef(novaChaveDeFormulario());
  const executarSensivel = useAcaoSensivel();
  const { notificar } = useToast();

  if (estado.status === "carregando") return <p className="text-sm text-ink-soft">Conferindo a equipe...</p>;
  if (estado.status === "erro") {
    return (
      <p role="alert" className="text-sm text-ink">
        Não foi possível conferir a equipe.
      </p>
    );
  }
  const previa = estado.dados;
  const pendentes = pendentesDaAtivacao(previa.people, escolhas);
  const resumo = resumoDaAtivacao(previa.people, escolhas);
  const corpo = escolhasDoCorpo(previa.people, escolhas);

  async function ativar() {
    if (!corpo || enviando) return;
    setEnviando(true);
    setErro(null);
    const r = await executarSensivel(() =>
      acaoAdministrativa(caminhoAtivar(tenantId), "POST", { requestKey: chave.current, expectedVersion: previa.version, choices: corpo }),
    );
    setEnviando(false);
    if (r.tipo === "ok") {
      notificar("Controle de caixa ativado.", "sucesso");
      aoAtivar();
      return;
    }
    if (r.tipo === "conflito" && r.codigo === "EQUIPE_ALTERADA") {
      setEscolhas({});
      recarregar();
    }
    setErro(mensagemDoCaixa(r));
  }

  const mudar = (id: string, e: EscolhaNaTela) => setEscolhas((atual) => ({ ...atual, [id]: e }));

  return (
    <section className="space-y-4" aria-labelledby="t-ativar" data-testid="ativacao">
      <h2 id="t-ativar" className="text-base font-semibold text-ink">
        Ativar o controle de caixa
      </h2>
      <p className="text-sm text-ink-soft">
        Para cada pessoa que recebe ou estorna hoje, escolha: operar o próprio caixa ou deixar de receber e estornar. Nada vem marcado. Quem fica sem
        caixa deixa de poder receber e estornar depois da ativação.
      </p>
      {previa.people.length === 0 && <p className="text-sm text-ink">Ninguém além de você recebe ou estorna hoje.</p>}
      <ul className="space-y-3">
        {previa.people.map((p) => (
          <EscolhaDaPessoa key={p.membershipId} pessoa={p} escolha={escolhas[p.membershipId] ?? { escolha: null }} aoMudar={(e) => mudar(p.membershipId, e)} />
        ))}
      </ul>
      <Cartao>
        <CartaoCorpo className="space-y-1 text-sm" data-testid="resumo-da-ativacao">
          <p className="font-semibold text-ink">Resumo</p>
          <p className="text-ink">Passam a operar caixa: {resumo.comCaixa.length ? resumo.comCaixa.join(", ") : "ninguém"}.</p>
          <p className="text-ink">Deixam de receber e estornar: {resumo.semCaixa.length ? resumo.semCaixa.join(", ") : "ninguém"}.</p>
          {resumo.semFechar.length > 0 && <p className="text-ink-soft">Sem fechar o próprio caixa (o dono encerra): {resumo.semFechar.join(", ")}.</p>}
          {pendentes.length > 0 && <p className="text-ink">Falta escolher para: {pendentes.map((p) => p.name).join(", ")}.</p>}
        </CartaoCorpo>
      </Cartao>
      {erro && (
        <p role="alert" className="text-sm text-ink">
          {erro}
        </p>
      )}
      <Botao type="button" className="min-h-11" disabled={!corpo || enviando} aria-busy={enviando} onClick={() => void ativar()} data-testid="confirmar-ativacao">
        {enviando ? "Ativando..." : "Ativar o controle de caixa"}
      </Botao>
    </section>
  );
}

function EscolhaDaPessoa({ pessoa, escolha, aoMudar }: { pessoa: PessoaDaAtivacao; escolha: EscolhaNaTela; aoMudar: (e: EscolhaNaTela) => void }) {
  const nome = `escolha-${pessoa.membershipId}`;
  const comCaixa = escolha.escolha === "CAIXA" ? escolha : null;
  return (
    <li className="space-y-2 rounded-lg border border-border bg-card p-3 text-sm" data-testid="pessoa-da-ativacao">
      <p className="font-semibold text-ink">{pessoa.name}</p>
      <p className="text-ink-soft">Hoje: {oQueRecebe(pessoa)}.</p>
      <fieldset className="space-y-1">
        <legend className="sr-only">Escolha para {pessoa.name}</legend>
        <label className="flex min-h-11 items-center gap-2 text-ink">
          <input type="radio" name={nome} checked={escolha.escolha === "CAIXA"} onChange={() => aoMudar({ escolha: "CAIXA", fechar: false, entrada: false, sangria: "BLOQUEADO" })} />
          Opera o próprio caixa
        </label>
        <label className="flex min-h-11 items-center gap-2 text-ink">
          <input type="radio" name={nome} checked={escolha.escolha === "SEM_CAIXA"} onChange={() => aoMudar({ escolha: "SEM_CAIXA" })} />
          Deixa de receber e estornar
        </label>
      </fieldset>
      {comCaixa && (
        <div className="space-y-1 border-t border-border pt-2">
          <label className="flex min-h-11 items-center gap-2 text-ink">
            <input type="checkbox" checked={comCaixa.fechar} onChange={(e) => aoMudar({ ...comCaixa, fechar: e.target.checked })} />
            Fecha o próprio caixa
          </label>
          <label className="flex min-h-11 items-center gap-2 text-ink">
            <input type="checkbox" checked={comCaixa.entrada} onChange={(e) => aoMudar({ ...comCaixa, entrada: e.target.checked })} />
            Registra entrada de dinheiro
          </label>
          <label className="block text-ink">
            Sangria
            <select
              className="mt-1 min-h-11 w-full rounded-[var(--radius-control)] border border-border-strong bg-card px-3"
              value={comCaixa.sangria}
              onChange={(e) => aoMudar({ ...comCaixa, sangria: e.target.value as NivelDaSangria })}
            >
              <option value="BLOQUEADO">Bloqueada</option>
              <option value="COM_AUTORIZACAO">Somente com autorização</option>
              <option value="DIRETO">Permitida diretamente</option>
            </select>
          </label>
        </div>
      )}
    </li>
  );
}

function Desativar({ tenantId, abertos, aoMudar }: { tenantId: string; abertos: number; aoMudar: () => void }) {
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const executarSensivel = useAcaoSensivel();
  const { notificar } = useToast();

  async function desativar() {
    if (enviando) return;
    setEnviando(true);
    setErro(null);
    const r = await executarSensivel(() => acaoAdministrativa(caminhoDesativar(tenantId), "POST", {}));
    setEnviando(false);
    if (r.tipo === "ok") {
      notificar("Controle de caixa desativado. O histórico dos caixas continua em Caixas.", "sucesso");
      aoMudar();
      return;
    }
    setErro(mensagemDoCaixa(r));
  }

  return (
    <Cartao>
      <CartaoCorpo className="space-y-2">
        <p className="text-sm text-ink-soft">
          Desativar só é possível com todos os caixas fechados. O histórico fica guardado, e as permissões de caixa ficam sem efeito até uma nova ativação.
        </p>
        {erro && (
          <p role="alert" className="text-sm text-ink">
            {erro}
          </p>
        )}
        <Botao type="button" variante="secundaria" className="min-h-11" disabled={enviando || abertos > 0} onClick={() => void desativar()} data-testid="desativar-controle">
          {enviando ? "Desativando..." : "Desativar o controle de caixa"}
        </Botao>
      </CartaoCorpo>
    </Cartao>
  );
}
