// Modelo em memória de um bucket do B2 com Object Lock (modo compliance) e
// regras de ciclo de vida, com relógio controlado pelo teste. Serve para
// provar, em dias simulados, que a retenção de 35 dias e de 13 meses
// funciona junto com as regras de exclusão (docs/runbooks/backup-piloto/
// regras-ciclo-de-vida.json).
//
// O que o modelo segue, da documentação da Backblaze (consultada em
// 16/12/2026):
// - todo bucket é versionado; esconder um arquivo grava um marcador e deixa a
//   versão anterior guardada (e cobrada) até ser apagada;
// - em compliance, nenhuma versão travada é apagada antes da data, e a data só
//   pode ser estendida;
// - as regras rodam uma vez por dia: `daysFromUploadingToHiding` esconde a
//   versão atual N dias depois do envio; `daysFromHidingToDeleting` apaga a
//   versão escondida (ou substituída) M dias depois; versão travada não é
//   apagada, e a regra tenta de novo nos dias seguintes.
//
// O que a documentação NÃO diz, e por isso o modelo testa dos dois jeitos
// (`esconderTravado`): se o B2 aceita esconder uma versão ainda travada. Em
// qualquer dos dois, nada pode sumir antes da data de retenção.
//
// Não é o B2: o comportamento real só é provado na ativação (roteiro,
// seção 4, itens do Object Lock e do dia 38).

export const DIA_MS = 86_400_000;

export interface RegraDeCicloDeVida {
  fileNamePrefix: string;
  daysFromUploadingToHiding: number | null;
  daysFromHidingToDeleting: number | null;
}

export interface VersaoSimulada {
  chave: string;
  versao: string;
  marcador: boolean;
  tamanho: number;
  enviadaEm: number;
  retencaoAte: number | null;
  /** Desde quando deixou de ser a atual (substituída ou escondida). */
  naoAtualDesde: number | null;
}

export interface Exclusao {
  chave: string;
  versao: string;
  enviadaEm: number;
  retencaoAte: number | null;
  apagadaEm: number;
}

export class BucketSimulado {
  versoes: VersaoSimulada[] = [];
  exclusoes: Exclusao[] = [];
  private contador = 0;

  constructor(private readonly opcoes: { retencaoPadraoDias?: number; esconderTravado?: boolean } = {}) {}

  private historico(chave: string) {
    return this.versoes.filter((v) => v.chave === chave);
  }

  private atualDe(chave: string) {
    return this.historico(chave).at(-1) ?? null;
  }

  private gravar(chave: string, marcador: boolean, tamanho: number, agora: number, retencaoAte: number | null) {
    const anterior = this.atualDe(chave);
    if (anterior && anterior.naoAtualDesde === null) anterior.naoAtualDesde = agora;
    const v: VersaoSimulada = { chave, versao: `v${++this.contador}`, marcador, tamanho, enviadaEm: agora, retencaoAte, naoAtualDesde: null };
    this.versoes.push(v);
    return v;
  }

  /** PUT com retenção COMPLIANCE explícita, ou a padrão do bucket. */
  enviar(chave: string, tamanho: number, agora: number, retencaoAte?: number) {
    const padrao = this.opcoes.retencaoPadraoDias ? agora + this.opcoes.retencaoPadraoDias * DIA_MS : null;
    return this.gravar(chave, false, tamanho, agora, retencaoAte ?? padrao);
  }

  /** Chaves cuja versão atual não é um marcador (o que ListObjectsV2 lista). */
  listarAtuais(prefixo: string) {
    const chaves = new Set(this.versoes.filter((v) => v.chave.startsWith(prefixo)).map((v) => v.chave));
    return [...chaves].filter((c) => !this.atualDe(c)!.marcador).sort();
  }

  /** O que ListObjectVersions devolve: versões (com tamanho) e marcadores. */
  listarVersoes(prefixo: string) {
    const doPrefixo = this.versoes.filter((v) => v.chave.startsWith(prefixo));
    return {
      versoes: doPrefixo
        .filter((v) => !v.marcador)
        .map((v) => ({ chave: v.chave, versao: v.versao, tamanho: v.tamanho, ultimaModificacao: new Date(v.enviadaEm).toISOString(), atual: this.atualDe(v.chave) === v })),
      marcadores: doPrefixo.filter((v) => v.marcador).length,
    };
  }

  /**
   * Exclusão de uma versão por quem tem a chave. A chave do backup não tem
   * `deleteFiles`; mesmo com ela, compliance recusa antes da data.
   */
  apagarVersao(chave: string, versao: string, agora: number, { podeApagar }: { podeApagar: boolean }) {
    if (!podeApagar) return 'sem_permissao' as const;
    const v = this.versoes.find((x) => x.chave === chave && x.versao === versao);
    if (!v) return 'inexistente' as const;
    if (!v.marcador && v.retencaoAte !== null && agora < v.retencaoAte) return 'travada' as const;
    this.remover(v, agora);
    return 'apagada' as const;
  }

  /** Compliance: a data de retenção só pode ser estendida. */
  mudarRetencao(chave: string, versao: string, novaData: number) {
    const v = this.versoes.find((x) => x.chave === chave && x.versao === versao);
    if (!v || v.marcador) return 'inexistente' as const;
    if (v.retencaoAte !== null && novaData < v.retencaoAte) return 'recusada' as const;
    v.retencaoAte = novaData;
    return 'estendida' as const;
  }

  private remover(v: VersaoSimulada, agora: number) {
    const i = this.versoes.indexOf(v);
    if (i < 0) return;
    // Remover a atual não "ressuscita" a anterior: no B2, a atual só sai
    // depois de escondida, e aqui só versões não atuais são removidas.
    this.versoes.splice(i, 1);
    if (!v.marcador) this.exclusoes.push({ chave: v.chave, versao: v.versao, enviadaEm: v.enviadaEm, retencaoAte: v.retencaoAte, apagadaEm: agora });
  }

  /** Uma passada diária das regras. */
  aplicarCicloDeVida(regras: RegraDeCicloDeVida[], agora: number) {
    for (const regra of regras) {
      const chaves = [...new Set(this.versoes.filter((v) => v.chave.startsWith(regra.fileNamePrefix)).map((v) => v.chave))];
      for (const chave of chaves) {
        const atual = this.atualDe(chave)!;
        if (regra.daysFromUploadingToHiding !== null && !atual.marcador && agora - atual.enviadaEm >= regra.daysFromUploadingToHiding * DIA_MS) {
          const travada = atual.retencaoAte !== null && agora < atual.retencaoAte;
          if (!travada || this.opcoes.esconderTravado !== false) this.gravar(chave, true, 0, agora, null);
        }
        if (regra.daysFromHidingToDeleting !== null) {
          for (const v of this.historico(chave)) {
            if (v.marcador || v.naoAtualDesde === null) continue;
            if (agora - v.naoAtualDesde < regra.daysFromHidingToDeleting * DIA_MS) continue;
            if (v.retencaoAte !== null && agora < v.retencaoAte) continue;
            this.remover(v, agora);
          }
          // Marcador sozinho, sem versão guardada atrás: sai também.
          const resto = this.historico(chave);
          if (resto.length && resto.every((v) => v.marcador) && agora - resto.at(-1)!.enviadaEm >= regra.daysFromHidingToDeleting * DIA_MS) {
            for (const m of resto) this.remover(m, agora);
          }
        }
      }
    }
  }
}
