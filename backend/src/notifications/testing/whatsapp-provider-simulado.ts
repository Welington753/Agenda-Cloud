// Provedor de TESTE. Fica em `testing/`, que o build de produção
// (tsconfig.build.json) não compila: o comando da fila e a API nunca
// conseguem instanciá-lo, e nenhuma mensagem real é marcada como aceita ou
// entregue sem passar pela Meta.
import type { MensagemParaEnviar, ProvedorWhatsapp, ResultadoDoEnvio } from '../whatsapp-provider.js';

/**
 * Grava o que "enviaria" e responde o que o teste mandar. Não abre conexão
 * nenhuma.
 */
export class ProvedorWhatsappSimulado implements ProvedorWhatsapp {
  readonly enviadas: MensagemParaEnviar[] = [];
  private proximos: (ResultadoDoEnvio | Error)[] = [];
  private contador = 0;

  constructor(readonly idempotente = false) {}

  /** Próximas respostas, em ordem; esgotadas, volta a aceitar. */
  responder(...resultados: (ResultadoDoEnvio | Error)[]): void {
    this.proximos.push(...resultados);
  }

  async enviar(mensagem: MensagemParaEnviar): Promise<ResultadoDoEnvio> {
    this.enviadas.push(mensagem);
    const proximo = this.proximos.shift();
    if (proximo instanceof Error) throw proximo;
    if (proximo) return proximo;
    this.contador += 1;
    return { tipo: 'aceita', idDaMensagem: `simulada-${this.contador}-${mensagem.chaveDeIdempotencia}` };
  }
}
