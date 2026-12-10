// Aviso da transição do caixa obrigatório no PDV (docs/plans/caixa-obrigatorio-no-pdv.md,
// seção 4.2). Só texto: não bloqueia nada e não liga a obrigatoriedade, que é
// uma chave do banco ligada por roteiro.
//
// A data vem de `NEXT_PUBLIC_DATA_CAIXA_OBRIGATORIO_NO_PDV` (AAAA-MM-DD), lida
// no build do web. Sem a variável, ou com um valor inválido, nenhum aviso
// aparece em lugar nenhum. A data e o prazo dependem da aprovação do
// responsável: a variável só é definida no build publicado depois dela.
//
// Quem vê: o dono de estabelecimento com o PDV contratado.
// - Controle desligado: o aviso completo em Configurações > Caixa, A receber e
//   Balcão.
// - Controle ativo: só a linha resumida, em Configurações > Caixa.
// Depois da data o aviso some: a partir dela valem as mensagens das recusas.

/** Data configurada da transição, ou null (sem aviso). */
export function dataDaTransicao(valor: string | undefined | null): string | null {
  if (!valor) return null;
  const texto = valor.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;
  const [ano, mes, dia] = texto.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return texto;
}

/** AAAA-MM-DD para DD/MM/AAAA. */
export function dataParaExibir(data: string): string {
  const [ano, mes, dia] = data.split("-");
  return `${dia}/${mes}/${ano}`;
}

export type TelaDoAviso = "configuracoes-caixa" | "a-receber" | "balcao";

export interface EntradaDoAviso {
  /** Saída de `dataDaTransicao`. */
  data: string | null;
  /** Hoje, AAAA-MM-DD, no fuso de Brasília. */
  hoje: string;
  /** Dono do estabelecimento com o PDV (adicional Vendas) contratado. */
  donoComPdv: boolean;
  controleAtivo: boolean;
  tela: TelaDoAviso;
}

export interface AvisoDoCaixaObrigatorio {
  tipo: "completo" | "resumido";
  /** Um parágrafo por item. */
  paragrafos: readonly string[];
}

export function avisoDoCaixaObrigatorio({ data, hoje, donoComPdv, controleAtivo, tela }: EntradaDoAviso): AvisoDoCaixaObrigatorio | null {
  if (!data || hoje > data || !donoComPdv) return null;
  const quando = dataParaExibir(data);
  if (!controleAtivo) {
    return {
      tipo: "completo",
      paragrafos: [
        `A partir de ${quando}, receber e estornar vendas pelo PDV exigirá o controle de caixa ativo e o caixa aberto de quem executar a operação. Registrar vendas continuará permitido sem caixa aberto. Com PDV contratado, o controle não poderá mais ser desligado após essa data.`,
        "Ao ativar o controle, os recebimentos e estornos da Agenda também passarão a exigir caixa aberto. Em Configurações > Caixa, confira quem poderá operar caixa. Cada pessoa que receber ou estornar deverá abrir o próprio caixa.",
      ],
    };
  }
  if (tela !== "configuracoes-caixa") return null;
  return {
    tipo: "resumido",
    paragrafos: [`A partir de ${quando}, com o PDV contratado, o controle de caixa não poderá mais ser desligado.`],
  };
}
