// Limite de tentativas da autorização pontual (docs/plans/permissoes-individuais.md,
// seção 3.3, passo 1). Conta só as RECUSAS (senha errada, autorizador sem
// permissão, suspenso, de outro estabelecimento ou o próprio executor), por
// quem executa e por quem foi indicado como autorizador, no mesmo
// estabelecimento. Atingido o limite, a autorização fica bloqueada até a
// janela passar, sem nem conferir a senha: ninguém testa senhas em série
// pela tela de outra pessoa.
//
// Store em memória, como os limites de login (uma instância só, ressalva de
// login-rate-limit.ts). Reiniciar a API zera as contagens.
export const APPROVAL_FAILURE_LIMIT = 5;
export const APPROVAL_WINDOW_MS = 15 * 60 * 1000;

export class ApprovalAttempts {
  private readonly falhas = new Map<string, number[]>();

  constructor(
    private readonly limite = APPROVAL_FAILURE_LIMIT,
    private readonly janelaMs = APPROVAL_WINDOW_MS,
  ) {}

  private recentes(chave: string, agora: number): number[] {
    const lista = (this.falhas.get(chave) ?? []).filter((t) => agora - t < this.janelaMs);
    if (lista.length) this.falhas.set(chave, lista);
    else this.falhas.delete(chave);
    return lista;
  }

  /** Alguma das chaves atingiu o limite dentro da janela. */
  bloqueado(chaves: readonly string[], agora: number): boolean {
    return chaves.some((c) => this.recentes(c, agora).length >= this.limite);
  }

  registrarFalha(chaves: readonly string[], agora: number): void {
    for (const c of chaves) this.falhas.set(c, [...this.recentes(c, agora), agora]);
  }

  /** Reserva a tentativa ANTES de conferir a senha: ela já conta como
   * recusa e só sai se a autorização for aceita (como o
   * `skipSuccessfulRequests` do express-rate-limit, account-rate-limit.ts).
   * Conferir e contar acontecem no mesmo passo síncrono, então pedidos em
   * paralelo não passam todos pela conferência antes da primeira recusa ser
   * contada. Devolve `null` quando já está bloqueado; senão, a função que
   * desfaz a reserva. */
  reservar(chaves: readonly string[], agora: number): (() => void) | null {
    if (this.bloqueado(chaves, agora)) return null;
    this.registrarFalha(chaves, agora);
    return () => {
      for (const c of chaves) {
        const lista = this.falhas.get(c);
        const i = lista?.indexOf(agora) ?? -1;
        if (!lista || i < 0) continue;
        lista.splice(i, 1);
        if (!lista.length) this.falhas.delete(c);
      }
    };
  }

  /** Zera as contagens (só os testes chamam, entre cenários). */
  limpar(): void {
    this.falhas.clear();
  }
}

/** A instância da API (uma só, como os limites de login). */
export const tentativasDeAutorizacao = new ApprovalAttempts();

export function chavesDaTentativa(tenantId: string, executorMembershipId: string, approverMembershipId: string): string[] {
  return [`executor:${tenantId}:${executorMembershipId}`, `autorizador:${tenantId}:${approverMembershipId}`];
}
