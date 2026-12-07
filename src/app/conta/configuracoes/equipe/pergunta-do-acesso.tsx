"use client";

// A pergunta antes de suspender, reativar ou remover um acesso, e a recusa da
// remoção (src/lib/equipe/remocao.ts): quando há venda em espera ou histórico
// de caixa, a mesma janela explica o motivo e oferece suspender, sem o dono
// precisar procurar a outra ação.
import { useState } from "react";
import { Botao, LinkBotao } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAcaoSensivel } from "@/components/administracao/reautenticacao";
import { acaoAdministrativa, type ResultadoAcao } from "@/lib/administracao/api-contas";
import { ROTA_BALCAO } from "@/lib/conta/rotas";
import type { AcessoNaLista } from "@/lib/equipe/contratos";
import { recusaDaRemocao, type RecusaDaRemocao } from "@/lib/equipe/remocao";
import { TEXTO_PERGUNTA, explicacao, type Pergunta } from "./situacao-do-acesso";

const CHAMADA: Record<Pergunta, { metodo: "POST" | "DELETE"; sufixo: string; sucesso: string }> = {
  suspender: { metodo: "POST", sufixo: "/suspend", sucesso: "Acesso suspenso." },
  reativar: { metodo: "POST", sufixo: "/reactivate", sucesso: "Acesso reativado." },
  remover: { metodo: "DELETE", sufixo: "", sucesso: "Acesso removido." },
};

export function PerguntaDoAcesso({
  pergunta,
  acesso,
  base,
  aoFechar,
  aoResponder,
}: {
  pergunta: Pergunta;
  acesso: AcessoNaLista;
  /** Caminho da equipe na API (`/tenants/:id/team`). */
  base: string;
  aoFechar: () => void;
  aoResponder: (r: ResultadoAcao<unknown>, sucesso: string) => void;
}) {
  const executarSensivel = useAcaoSensivel();
  const [ocupado, setOcupado] = useState(false);
  const [recusa, setRecusa] = useState<RecusaDaRemocao | null>(null);
  const fechar = () => !ocupado && aoFechar();

  async function executar(acao: Pergunta) {
    if (ocupado) return;
    setOcupado(true);
    const { metodo, sufixo, sucesso } = CHAMADA[acao];
    const r = await executarSensivel(() => acaoAdministrativa(`${base}/members/${encodeURIComponent(acesso.membershipId)}${sufixo}`, metodo));
    setOcupado(false);
    const recusada = acao === "remover" ? recusaDaRemocao(r) : null;
    if (recusada) return setRecusa(recusada);
    aoFechar();
    aoResponder(r, sucesso);
  }

  if (recusa) {
    return (
      <Modal
        aberto
        aoFechar={fechar}
        titulo={recusa.titulo}
        rodape={
          <div className="flex flex-wrap justify-end gap-2">
            <Botao variante="secundaria" onClick={fechar} disabled={ocupado} className="min-h-11">
              Fechar
            </Botao>
            {recusa.verEsperas && (
              <LinkBotao href={`${ROTA_BALCAO}?esperas=1`} variante="secundaria" className="min-h-11" data-testid="ver-esperas-do-acesso">
                Ver vendas em espera
              </LinkBotao>
            )}
            {acesso.status === "ACTIVE" && (
              <Botao onClick={() => void executar("suspender")} disabled={ocupado} className="min-h-11">
                {TEXTO_PERGUNTA.suspender.botao}
              </Botao>
            )}
          </div>
        }
      >
        <p role="alert" data-testid="recusa-da-remocao">
          {recusa.mensagem}
        </p>
      </Modal>
    );
  }

  const texto = TEXTO_PERGUNTA[pergunta];
  return (
    <Modal
      aberto
      aoFechar={fechar}
      titulo={texto.titulo}
      rodape={
        <>
          <Botao variante="secundaria" onClick={fechar} disabled={ocupado} className="min-h-11">
            Cancelar
          </Botao>
          <Botao variante={texto.perigo ? "perigo" : "primaria"} onClick={() => void executar(pergunta)} disabled={ocupado} className="min-h-11">
            {texto.botao}
          </Botao>
        </>
      }
    >
      <p>{explicacao(pergunta, acesso)}</p>
    </Modal>
  );
}
