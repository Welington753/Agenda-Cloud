// Rótulos em português dos papéis reais de estabelecimento (`EstablishmentRole`
// do backend) — só apresentação, nunca usado para decidir permissão nenhuma
// (o menu e as telas decidem pelas áreas da sessão, e o servidor refaz a prova
// em toda requisição).
import type { PapelEstabelecimentoReal, TenantContextReal } from "@/lib/api/auth-api";

export const ROTULO_PAPEL_ESTABELECIMENTO_REAL: Record<PapelEstabelecimentoReal, string> = {
  DONO: "Dono(a)",
  GERENTE: "Gerente",
  RECEPCIONISTA: "Recepcionista",
  PROFISSIONAL: "Profissional",
};

/** Como o vínculo aparece para a própria pessoa. Um acesso com permissões
 * individuais tem o papel interno GERENTE, que não é cargo: aparece como
 * "Equipe". O cargo não vem na sessão. */
export function rotuloDoVinculo(contexto: Pick<TenantContextReal, "role" | "accessModel">): string {
  if (contexto.accessModel === "INDIVIDUAL" && contexto.role !== "DONO") return "Equipe";
  return ROTULO_PAPEL_ESTABELECIMENTO_REAL[contexto.role];
}
