"use client";

// Situação de um acesso da equipe (selo) e os textos das perguntas de
// suspender, reativar e remover.
import { AlertTriangle, CircleCheck, CirclePause, CircleSlash, Crown, History, type LucideIcon } from "lucide-react";
import { Badge, type CorBadge } from "@/components/ui/badge-base";
import { ROTULO_SITUACAO, type AcessoNaLista, type SituacaoNaEquipe } from "@/lib/equipe/contratos";

export const ESTILO_SITUACAO: Record<SituacaoNaEquipe, { cor: CorBadge; icone: LucideIcon }> = {
  OWNER: { cor: "destaque", icone: Crown },
  ACTIVE: { cor: "sucesso", icone: CircleCheck },
  SUSPENDED: { cor: "aviso", icone: CirclePause },
  PROFESSIONAL_INACTIVE: { cor: "neutro", icone: CircleSlash },
  PERMISSIONS_PENDING: { cor: "aviso", icone: AlertTriangle },
  LEGACY_ROLE: { cor: "neutro", icone: History },
  INVITED: { cor: "info", icone: History },
  NO_ACCESS: { cor: "neutro", icone: CircleSlash },
};

export function SituacaoDoAcesso({ situacao }: { situacao: SituacaoNaEquipe }) {
  const { cor, icone: Icone } = ESTILO_SITUACAO[situacao];
  return (
    <Badge cor={cor} data-testid="situacao-acesso">
      <Icone size={14} aria-hidden="true" />
      {ROTULO_SITUACAO[situacao]}
    </Badge>
  );
}

export type Pergunta = "suspender" | "reativar" | "remover";

export const TEXTO_PERGUNTA: Record<Pergunta, { titulo: string; botao: string; perigo?: boolean }> = {
  suspender: { titulo: "Suspender o acesso?", botao: "Suspender acesso" },
  reativar: { titulo: "Reativar o acesso?", botao: "Reativar acesso" },
  remover: { titulo: "Remover o acesso?", botao: "Remover acesso", perigo: true },
};

export function explicacao(pergunta: Pergunta, acesso: AcessoNaLista): string {
  const pessoa = acesso.user.name;
  switch (pergunta) {
    case "suspender":
      return `${pessoa} deixa de acessar este estabelecimento já na próxima ação, mesmo com o aplicativo aberto. A conta, a senha e o acesso a outros estabelecimentos continuam. A vaga do plano fica livre; reativar depois depende de haver vaga.`;
    case "reativar":
      return `${pessoa} volta a acessar este estabelecimento com as permissões que tinha. Ocupa de novo uma vaga do plano.`;
    case "remover":
      return `O vínculo de ${pessoa} com este estabelecimento é apagado, com as permissões dele. A conta da pessoa, o acesso a outros estabelecimentos, o cadastro do profissional e as reservas continuam. Para dar acesso de novo, crie outro acesso. Quem tem venda em espera ou histórico de caixa não pode ser removido, só suspenso.`;
  }
}
