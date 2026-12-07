"use client";

// Venda em espera (docs/plans/pdv-balcao.md, seção 3.4; protótipo
// pdv-nova-venda): a barra "Guardar em espera" / "Em espera (n)" e a lista,
// no carrinho do Balcão (computador e celular) e na Venda digitada.
//
// - A lista vem do servidor (o que esta conta pode ver agora); recarrega
//   depois de guardar, confirmar ou descartar.
// - Guardar tem chave de pedido: resposta perdida trava a tela e "Guardar de
//   novo" repete a MESMA chave com o MESMO corpo (o servidor devolve a mesma
//   espera, sem criar outra). Com uma espera aberta do mesmo tipo, guardar
//   atualiza essa espera com a versão lida (outra tela que mudou antes leva
//   a 409, nunca a sobrescrita). Se a espera já virou venda ou foi descartada,
//   a tela diz isso e o botão de guardar para: "Guardar em nova espera", no
//   aviso, é a única forma de criar outra com o mesmo conteúdo.
// - Retomar lê a espera de novo no servidor (preços, disponibilidade e saldo
//   de agora). Com o carrinho cheio, pergunta antes: "Guardar atual e
//   retomar". A espera de outro tipo abre na tela dela.
// - Descartar pede confirmação na linha e leva a versão da lista.
// - Espera não é venda: nada aqui baixa estoque, recebe ou mexe no caixa.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Botao, LinkBotao } from "@/components/ui/button";
import { acaoAdministrativa, mensagemDoResultado } from "@/lib/administracao/api-contas";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import { caminhoDescartarEspera, caminhoEsperas, ehEsperaDescartada, ehListaDeEsperas, type ResumoDaEspera } from "@/lib/api/esperas-api";
import type { TipoDeVenda } from "@/lib/api/vendas-api";
import { ROTA_BALCAO, ROTA_VENDA_DIGITADA } from "@/lib/conta/rotas";
import { detalheDaEspera, ehEsperaAlterada, ehEsperaInexistente, enderecoParaRetomar, guardarCriaOutraEspera, horaDaEspera, mensagemDaEspera, tituloDaEspera } from "@/lib/vendas/espera";
import type { EsperaNaTela } from "./use-esperas";

export function BarraDeEsperas({
  tenantId,
  tipo,
  tela,
  podeGuardar,
  conteudoAtual,
  desativado,
}: {
  tenantId: string;
  /** O tipo desta tela: a espera do outro tipo abre na tela dela. */
  tipo: TipoDeVenda;
  tela: EsperaNaTela;
  podeGuardar: boolean;
  /** "O carrinho atual tem 2 itens." quando há algo que se perderia ao
   * retomar outra espera; `null` com a tela vazia. */
  conteudoAtual: string | null;
  /** A venda está sendo enviada (ou com resultado desconhecido). */
  desativado: boolean;
}) {
  const { esperas, aberta, listaAberta } = tela;
  const aoAlternarLista = tela.setListaAberta;
  const aoGuardar = () => void tela.guardar();
  const aoRetomar = (e: ResumoDaEspera, guardarAntes: boolean) => void tela.retomar(e.id, guardarAntes);
  /** Descartada a espera aberta, a tela fica com o conteúdo, sem espera. */
  const aoDescartar = (id: string) => {
    if (aberta?.id === id) tela.soltar();
  };
  const router = useRouter();
  const [trocando, setTrocando] = useState<string | null>(null);
  const [descartando, setDescartando] = useState<string | null>(null);
  const [emVoo, setEmVoo] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const lista = esperas.esperas ?? [];
  const n = lista.length;
  const guardando = esperas.envio.fase === "enviando";
  const incerto = esperas.envio.fase === "incerto";
  const encerrada = esperas.envio.fase === "recusado" && guardarCriaOutraEspera(esperas.envio.resultado);
  const ocupado = desativado || guardando || tela.retomando || emVoo !== null;

  function retomar(e: ResumoDaEspera) {
    setMensagem(null);
    setDescartando(null);
    if (e.kind !== tipo) {
      router.push(enderecoParaRetomar(e.kind, e.id, { balcao: ROTA_BALCAO, digitada: ROTA_VENDA_DIGITADA }));
      return;
    }
    if (conteudoAtual) {
      setTrocando(e.id);
      return;
    }
    aoRetomar(e, false);
  }

  async function descartar(e: ResumoDaEspera) {
    if (emVoo) return;
    setEmVoo(e.id);
    setMensagem(null);
    const r = await acaoAdministrativa(caminhoDescartarEspera(tenantId, e.id), "POST", { expectedVersion: e.version });
    setEmVoo(null);
    setDescartando(null);
    if (r.tipo === "ok" && ehEsperaDescartada(r.dados)) {
      setMensagem(`${tituloDaEspera(e)} descartada.`);
      aoDescartar(e.id);
    } else if (r.tipo === "ok") {
      setMensagem("Não foi possível confirmar o descarte. A lista foi atualizada: confira.");
    } else if (ehEsperaInexistente(r)) {
      // Já descartada ou concluída (inclusive por um envio anterior desta tela).
      setMensagem("Esta espera já não existe mais: a lista foi atualizada.");
      aoDescartar(e.id);
    } else {
      setMensagem(mensagemDaEspera(r, "descartar") ?? mensagemDoResultado(r));
    }
    esperas.recarregar();
  }

  return (
    <div data-testid="esperas">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-paper-muted/40 px-3.5 py-2">
        <Botao
          type="button"
          variante="secundaria"
          tamanho="sm"
          className="min-h-11"
          disabled={ocupado || encerrada || (!incerto && !podeGuardar)}
          aria-busy={guardando}
          onClick={aoGuardar}
          data-testid="guardar-espera"
        >
          {guardando ? "Guardando..." : incerto ? "Guardar de novo" : aberta && aberta.kind === tipo ? `Atualizar a Espera ${aberta.number}` : "Guardar em espera"}
        </Botao>
        <Botao
          type="button"
          variante="secundaria"
          tamanho="sm"
          className="min-h-11"
          aria-expanded={listaAberta}
          aria-controls="lista-de-esperas"
          disabled={n === 0 && !listaAberta}
          onClick={() => {
            aoAlternarLista(!listaAberta);
            setTrocando(null);
            setDescartando(null);
          }}
          data-testid="abrir-esperas"
        >
          Em espera ({n})
        </Botao>
      </div>
      {incerto && (
        <p role="alert" className="mx-3.5 mt-2 text-sm text-ink" data-testid="espera-incerta">
          Não foi possível confirmar com o servidor. A espera pode ter sido guardada. “Guardar de novo” repete exatamente o mesmo pedido: se ele já foi
          gravado, o servidor diz o que houve com a espera, sem criar outra.
        </p>
      )}
      {esperas.envio.fase === "recusado" && (
        <p role="alert" className="mx-3.5 mt-2 text-sm text-ink" data-testid="erro-espera">
          {mensagemDaEspera(esperas.envio.resultado, "guardar") ?? mensagemDoResultado(esperas.envio.resultado)} {encerrada ? "Nada foi guardado de novo: o conteúdo continua nesta tela." : "Nada foi gravado."}
          {ehEsperaAlterada(esperas.envio.resultado) && aberta && (
            <button type="button" className="ml-1 min-h-11 font-semibold text-[color:var(--color-accent-hover)] underline" disabled={ocupado} onClick={() => void tela.abrirVersaoAtual()} data-testid="abrir-versao-atual">
              Abrir a versão atual
            </button>
          )}
          {encerrada && (
            <button type="button" className="ml-1 min-h-11 font-semibold text-[color:var(--color-accent-hover)] underline disabled:opacity-50" disabled={ocupado || !podeGuardar} onClick={aoGuardar} data-testid="guardar-nova-espera">
              Guardar em nova espera
            </button>
          )}
        </p>
      )}
      {tela.retomando && (
        <p role="status" className="mx-3.5 mt-2 text-sm text-ink-soft">
          Abrindo a espera...
        </p>
      )}
      {tela.faixa && (
        <p role="status" className="mx-3.5 mt-2 rounded-md bg-accent-soft px-2.5 py-2 text-sm text-ink" data-testid="faixa-da-retomada">
          {tela.faixa}
        </p>
      )}
      {listaAberta && (
        <div id="lista-de-esperas" role="region" aria-label="Vendas em espera" className="grid gap-1.5 border-b border-border bg-paper-muted/40 px-3.5 py-2">
          {esperas.erroDaLista && <p className="text-sm text-ink">Não foi possível carregar as esperas agora.</p>}
          {n === 0 && !esperas.erroDaLista && <p className="text-sm text-ink-soft">Nenhuma venda em espera.</p>}
          <ul className="grid gap-1.5" data-testid="lista-de-esperas">
            {lista.map((e) => {
              const titulo = tituloDaEspera(e);
              const estaAberta = aberta?.id === e.id;
              return (
                <li key={e.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-card px-2.5 py-2" data-testid="espera-item">
                  <div className="min-w-0">
                    <p className="text-sm">
                      <b className="text-ink">{titulo}</b> <span className="text-xs text-ink-soft">{horaDaEspera(e.createdAt)}</span>
                    </p>
                    <p className="truncate text-xs text-ink-soft">{detalheDaEspera(e)}</p>
                  </div>
                  <div className="flex items-center justify-end gap-1">
                    {estaAberta ? (
                      <span className="px-2 text-xs font-semibold text-[color:var(--color-accent-hover)]">Aberta aqui</span>
                    ) : (
                      <Botao type="button" variante="secundaria" tamanho="sm" className="min-h-11" disabled={ocupado} onClick={() => retomar(e)} data-testid="retomar-espera">
                        Retomar
                      </Botao>
                    )}
                    {descartando !== e.id && (
                      <button
                        type="button"
                        className="min-h-11 px-2 text-sm font-semibold text-[color:var(--color-accent-hover)] underline disabled:opacity-50"
                        disabled={ocupado}
                        aria-label={`Descartar ${titulo}`}
                        onClick={() => {
                          setDescartando(e.id);
                          setTrocando(null);
                        }}
                        data-testid="descartar-espera"
                      >
                        Descartar
                      </button>
                    )}
                  </div>
                  {descartando === e.id && (
                    <div className="col-span-2 flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-ink">Descartar a {titulo}? Ela some da lista para todos.</span>
                      <button
                        type="button"
                        className="min-h-11 px-2 font-semibold text-[color:var(--color-danger)] underline disabled:opacity-50"
                        disabled={emVoo !== null}
                        aria-busy={emVoo === e.id}
                        onClick={() => void descartar(e)}
                        data-testid="confirmar-descartar-espera"
                      >
                        {emVoo === e.id ? "Descartando..." : "Sim, descartar"}
                      </button>
                      <button type="button" className="min-h-11 px-2 font-semibold text-ink-soft underline" disabled={emVoo !== null} onClick={() => setDescartando(null)}>
                        Não
                      </button>
                    </div>
                  )}
                  {trocando === e.id && conteudoAtual && (
                    <div role="group" aria-label="Trocar de espera" className="col-span-2 rounded-md bg-accent-soft px-2.5 py-2 text-sm text-ink">
                      {podeGuardar ? (
                        <p>
                          {conteudoAtual} Guardar o atual em espera e retomar a {titulo}?
                        </p>
                      ) : (
                        <p>{conteudoAtual} Ele não pode ser guardado como está: corrija ou esvazie antes de retomar a {titulo}.</p>
                      )}
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {podeGuardar && (
                          <Botao
                            type="button"
                            tamanho="sm"
                            className="min-h-11"
                            disabled={ocupado}
                            onClick={() => {
                              setTrocando(null);
                              aoRetomar(e, true);
                            }}
                            data-testid="guardar-e-retomar"
                          >
                            Guardar atual e retomar
                          </Botao>
                        )}
                        <Botao type="button" variante="secundaria" tamanho="sm" className="min-h-11" onClick={() => setTrocando(null)}>
                          Cancelar
                        </Botao>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {mensagem && (
            <p role="status" className="text-sm text-ink" data-testid="aviso-esperas">
              {mensagem}
            </p>
          )}
          <p className="text-xs text-ink-soft">Rascunho não é venda: não baixa nem reserva estoque e não mexe no caixa.</p>
        </div>
      )}
      {!listaAberta && mensagem && (
        <p role="status" className="mx-3.5 mt-2 text-sm text-ink" data-testid="aviso-esperas">
          {mensagem}
        </p>
      )}
    </div>
  );
}

/** Atalho do Meu caixa (protótipo: "Em espera (n)"): só com espera guardada
 * que esta conta pode ver; abre a lista no carrinho. */
export function AtalhoDasEsperas({ tenantId, destino }: { tenantId: string; destino: string }) {
  const { estado } = useLeituraPlataforma(caminhoEsperas(tenantId), ehListaDeEsperas);
  const n = estado.status === "pronto" ? estado.dados.drafts.length : 0;
  if (!n) return null;
  return (
    <LinkBotao href={`${destino}?esperas=1`} variante="secundaria" className="min-h-11 flex-col items-start gap-0 text-left" data-testid="atalho-esperas">
      <span>Em espera ({n})</span>
      <span className="text-xs font-normal text-ink-soft">Carrinhos guardados para retomar no Balcão.</span>
    </LinkBotao>
  );
}
