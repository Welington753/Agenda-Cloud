"use client";

// Venda em espera (docs/plans/pdv-balcao.md, seção 3.4): o que o Balcão e a
// Venda digitada compartilham. `useEsperas` fala com o servidor (lista,
// guardar com chave de pedido, ler); `useEsperaNaTela` liga isso à tela que
// hospeda: a espera aberta (com a versão lida), a faixa da retomada, a
// referência que vai na confirmação e o que fazer com cada resposta.
//
// - Guardar: resposta perdida trava a tela; "Guardar de novo" repete a MESMA
//   chave com o MESMO corpo. Sucesso limpa a tela.
// - Retomar: lê a espera no servidor AGORA (preços, disponibilidade e saldo
//   de agora). Repetir é seguro (só leitura).
// - Confirmar: a venda leva `draft` (id e versão retomada). Espera alterada
//   em outra tela (409) não sobrescreve nada: a pessoa abre a versão atual.
//   Espera que não existe mais (404): a tela solta a espera e avisa que
//   confirmar de novo registra uma venda nova.
import { useEffect, useRef, useState } from "react";
import { acaoAdministrativa, mensagemDoResultado, novaChaveDeFormulario, type ResultadoAcao } from "@/lib/administracao/api-contas";
import { useLeituraPlataforma } from "@/lib/administracao/use-leitura-plataforma";
import { caminhoDaEspera, caminhoEsperas, ehEsperaGravada, ehLeituraDaEspera, ehListaDeEsperas, type CorpoDaEspera, type EsperaRetomada, type ReferenciaDaEspera } from "@/lib/api/esperas-api";
import type { TipoDeVenda } from "@/lib/api/vendas-api";
import { concluirEnvio, descartarRecusa, formularioTravado, iniciarEnvio, novoEnvio, type EstadoDoEnvio } from "@/lib/vendas/envio";
import {
  avisoDeGuardada,
  ehEsperaAlterada,
  ehEsperaInexistente,
  esperaAberta,
  faixaDaRetomada,
  mensagemDaEspera,
  pedidoDeGuardar,
  type EsperaAberta,
  type PedidoDeGuardar,
} from "@/lib/vendas/espera";

type Recusa = Exclude<ResultadoAcao<unknown>, { tipo: "ok" }>;

/** Resultado de guardar: a espera gravada, ou a recusa (`null`: resposta
 * perdida ou clique repetido; o estado do envio diz qual). */
export type Guardou = { ok: true; espera: EsperaRetomada; atualizou: boolean } | { ok: false; recusa: Recusa | null };
export type Retomou = { ok: true; espera: EsperaRetomada } | { ok: false; recusa: Recusa };

/** A lista, guardar (com a chave do pedido) e ler. */
export function useEsperas(tenantId: string) {
  const leitura = useLeituraPlataforma(caminhoEsperas(tenantId), ehListaDeEsperas);
  const [envio, setEnvio] = useState<EstadoDoEnvio<PedidoDeGuardar>>(() => novoEnvio(novaChaveDeFormulario()));
  const emVoo = useRef(false);
  const dados = leitura.estado.status === "pronto" ? leitura.estado.dados : leitura.anterior;

  async function guardar(proposto: (chave: string) => CorpoDaEspera | null, aberta: EsperaAberta | null): Promise<Guardou> {
    if (emVoo.current) return { ok: false, recusa: null };
    const inicio = iniciarEnvio(envio, (chave) => {
      const corpo = proposto(chave);
      return corpo ? pedidoDeGuardar(tenantId, aberta, corpo) : null;
    });
    if (!inicio) return { ok: false, recusa: null };
    emVoo.current = true;
    setEnvio(inicio.estado);
    const r = await acaoAdministrativa(inicio.corpo.caminho, inicio.corpo.metodo, inicio.corpo.corpo);
    emVoo.current = false;
    if (r.tipo === "ok" && ehEsperaGravada(r.dados)) {
      setEnvio(novoEnvio(novaChaveDeFormulario()));
      leitura.recarregar();
      return { ok: true, espera: r.dados.draft, atualizou: inicio.corpo.metodo === "PUT" };
    }
    const proximo = concluirEnvio(inicio.estado, r.tipo === "ok" ? { tipo: "rede" } : r);
    setEnvio(proximo);
    if (r.tipo !== "ok" && (ehEsperaAlterada(r) || ehEsperaInexistente(r))) leitura.recarregar();
    return { ok: false, recusa: proximo.fase === "recusado" ? proximo.resultado : null };
  }

  /** Lê a espera agora (sem efeito no servidor: repetir é seguro). */
  async function ler(draftId: string): Promise<Retomou> {
    const r = await acaoAdministrativa(caminhoDaEspera(tenantId, draftId), "GET");
    if (r.tipo === "ok" && ehLeituraDaEspera(r.dados)) return { ok: true, espera: r.dados.draft };
    if (r.tipo !== "ok" && ehEsperaInexistente(r)) leitura.recarregar();
    return { ok: false, recusa: r.tipo === "ok" ? { tipo: "erro", mensagem: "Resposta inesperada do servidor." } : r };
  }

  return {
    esperas: dados?.drafts ?? null,
    erroDaLista: leitura.estado.status === "erro" ? leitura.estado.motivo : null,
    recarregar: leitura.recarregar,
    envio,
    /** A pessoa mudou o conteúdo depois de uma recusa de guardar. */
    esquecerRecusa: () => setEnvio(descartarRecusa),
    guardar,
    ler,
  };
}

export type Esperas = ReturnType<typeof useEsperas>;

/** `?espera=<id>` (retomar ao abrir) e `?esperas=1` (abrir a lista), lidos
 * uma vez. A tela só monta no navegador, depois da sessão. */
function lerEndereco(): { espera: string | null; lista: boolean } {
  if (typeof window === "undefined") return { espera: null, lista: false };
  const p = new URLSearchParams(window.location.search);
  return { espera: p.get("espera"), lista: p.get("esperas") === "1" };
}

export function useEsperaNaTela({
  tenantId,
  tipo,
  corpoDaEspera,
  aplicar,
  limpar,
  avisar,
}: {
  tenantId: string;
  tipo: TipoDeVenda;
  /** O conteúdo da tela como espera; `null` enquanto não pode ser guardado. */
  corpoDaEspera: (chave: string) => CorpoDaEspera | null;
  /** Troca o conteúdo da tela pela espera lida (só setters: roda também ao
   * abrir a tela com `?espera=`). */
  aplicar: (e: EsperaRetomada) => void;
  /** Limpa a tela (depois de guardar). */
  limpar: () => void;
  avisar: (texto: string | null) => void;
}) {
  const esperas = useEsperas(tenantId);
  const [inicio] = useState(lerEndereco);
  const [aberta, setAberta] = useState<EsperaAberta | null>(null);
  const [faixa, setFaixa] = useState<string | null>(null);
  const [listaAberta, setListaAberta] = useState(inicio.lista);
  const [retomando, setRetomando] = useState(inicio.espera !== null);
  const iniciou = useRef(false);

  function soltar() {
    setAberta(null);
    setFaixa(null);
  }

  async function guardar(): Promise<boolean> {
    const g = await esperas.guardar(corpoDaEspera, aberta);
    if (g.ok) {
      limpar();
      soltar();
      avisar(avisoDeGuardada(g.espera, g.atualizou, tipo === "PRODUTOS" ? "Carrinho" : "Venda digitada"));
      return true;
    }
    if (g.recusa && ehEsperaInexistente(g.recusa)) soltar();
    return false;
  }

  async function retomar(draftId: string, guardarAntes: boolean) {
    if (guardarAntes && !(await guardar())) return;
    setRetomando(true);
    const lida = await esperas.ler(draftId);
    setRetomando(false);
    if (!lida.ok) {
      avisar(mensagemDaEspera(lida.recusa, "retomar") ?? mensagemDoResultado(lida.recusa));
      return;
    }
    if (lida.espera.kind !== tipo) {
      avisar(tipo === "PRODUTOS" ? "Esta espera é de uma venda digitada: retome-a em Venda digitada." : "Esta espera é do Balcão: retome-a no Balcão.");
      return;
    }
    aplicar(lida.espera);
    setAberta(esperaAberta(lida.espera));
    setFaixa(faixaDaRetomada(lida.espera));
    setListaAberta(false);
    if (!guardarAntes) avisar(null);
  }

  useEffect(() => {
    if (iniciou.current) return;
    iniciou.current = true;
    if (inicio.espera) void retomar(inicio.espera, false);
    // Só ao abrir a tela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tira `?espera=`/`?esperas=1` do endereço (recarregar não retoma de novo).
  // Só depois de uma resposta do servidor: na montagem, a navegação que
  // trouxe o endereço ainda grava o histórico depois dos efeitos desta tela.
  // Estado `null` (como na documentação do Next): o roteador copia o estado
  // interno e passa a conhecer o endereço novo. Repassar `history.state`
  // pularia essa sincronia e o roteador devolveria o endereço antigo.
  const [enderecoLimpo, setEnderecoLimpo] = useState(!(inicio.espera || inicio.lista));
  const listaCarregada = esperas.esperas !== null || esperas.erroDaLista !== null;
  useEffect(() => {
    if (enderecoLimpo || retomando || !listaCarregada) return;
    window.history.replaceState(null, "", window.location.pathname);
    setEnderecoLimpo(true);
  }, [enderecoLimpo, retomando, listaCarregada]);

  /** A referência da espera na confirmação da venda. */
  const referencia: ReferenciaDaEspera | undefined = aberta ? { id: aberta.id, version: aberta.version } : undefined;

  /** Depois da resposta da venda: concluída ou espera que não existe mais,
   * a tela solta a espera. */
  function depoisDaVenda(r: ResultadoAcao<unknown>) {
    if (r.tipo === "ok" || ehEsperaInexistente(r)) {
      soltar();
      esperas.recarregar();
    }
  }

  return {
    esperas,
    aberta,
    faixa,
    listaAberta,
    setListaAberta,
    retomando,
    /** Guardar em curso, resultado desconhecido ou retomada em curso: a tela não muda. */
    ocupada: formularioTravado(esperas.envio) || retomando,
    guardar,
    retomar,
    soltar,
    referencia,
    depoisDaVenda,
    abrirVersaoAtual: () => (aberta ? retomar(aberta.id, false) : Promise.resolve()),
  };
}

export type EsperaNaTela = ReturnType<typeof useEsperaNaTela>;
