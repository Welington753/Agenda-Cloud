// Servidor HTTP FALSO da Graph API, só para testes: escuta em 127.0.0.1
// numa porta livre, grava cada pedido e responde o que o teste mandar.
// Nenhum pedido sai desta máquina; nenhum dado é real.
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

export type RespostaFalsa =
  | { tipo: 'json'; status: number; corpo: unknown; atrasoMs?: number }
  | { tipo: 'texto'; status: number; corpo: string; atrasoMs?: number; cabecalhos?: Record<string, string> }
  /** Nunca responde (até o servidor fechar). */
  | { tipo: 'pendurar' }
  /** Lê o pedido inteiro e derruba a conexão sem responder. */
  | { tipo: 'derrubar'; atrasoMs?: number };

export interface PedidoRecebido {
  metodo: string;
  caminho: string;
  cabecalhos: IncomingHttpHeaders;
  corpo: unknown;
  /** `Date.now()` da chegada. */
  chegada: number;
}

export interface ServidorMetaFalso {
  url: string;
  pedidos: PedidoRecebido[];
  responder: (...respostas: RespostaFalsa[]) => void;
  /** Esquece pedidos gravados, respostas não usadas e a resposta padrão. */
  limpar: () => void;
  /** Resposta usada quando a fila de respostas está vazia. */
  padrao: (resposta: RespostaFalsa | null) => void;
  fechar: () => Promise<void>;
}

/** `messages[0].id` fictício. */
type RespostaJson = Extract<RespostaFalsa, { tipo: 'json' }>;

export function respostaAceita(id: string, messageStatus?: string): RespostaJson {
  return {
    tipo: 'json',
    status: 200,
    corpo: {
      messaging_product: 'whatsapp',
      contacts: [{ input: 'ficticio', wa_id: 'ficticio' }],
      messages: [messageStatus ? { id, message_status: messageStatus } : { id }],
    },
  };
}

/** Corpo de erro no formato da Graph API. */
export function respostaDeErro(status: number, code: number): RespostaJson {
  return {
    tipo: 'json',
    status,
    corpo: {
      error: {
        message: `(#${code}) mensagem fictícia com dado que não pode vazar`,
        type: 'OAuthException',
        code,
        error_data: { messaging_product: 'whatsapp', details: 'detalhe fictício que não pode vazar' },
        fbtrace_id: 'TRACEFICTICIO',
      },
    },
  };
}

export async function iniciarServidorMetaFalso(): Promise<ServidorMetaFalso> {
  const pedidos: PedidoRecebido[] = [];
  const fila: RespostaFalsa[] = [];
  let contador = 0;
  // Ids únicos entre execuções: o banco descartável pode ser reaproveitado, e
  // `provider_message_id` é UNIQUE.
  const prefixo = randomUUID().slice(0, 8);
  let respostaPadrao: RespostaFalsa | null = null;
  const pendentes = new Set<ServerResponse>();

  const server: Server = createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on('data', (parte: Buffer) => partes.push(parte));
    req.on('end', () => {
      const bruto = Buffer.concat(partes).toString('utf8');
      let corpo: unknown = bruto;
      try {
        corpo = bruto ? JSON.parse(bruto) : null;
      } catch {
        // Fica o texto bruto.
      }
      pedidos.push({
        metodo: req.method ?? '',
        caminho: req.url ?? '',
        cabecalhos: req.headers,
        corpo,
        chegada: Date.now(),
      });
      contador += 1;
      const resposta = fila.shift() ?? respostaPadrao ?? respostaAceita(`wamid.FICTICIO-${prefixo}-${contador}`);

      if (resposta.tipo === 'pendurar') {
        pendentes.add(res);
        return;
      }
      const atraso = resposta.atrasoMs ?? 0;
      setTimeout(() => {
        if (resposta.tipo === 'derrubar') {
          req.socket.destroy();
          return;
        }
        if (resposta.tipo === 'json') {
          res.writeHead(resposta.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(resposta.corpo));
          return;
        }
        res.writeHead(resposta.status, { 'Content-Type': 'text/html', ...resposta.cabecalhos });
        res.end(resposta.corpo);
      }, atraso);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    pedidos,
    responder: (...respostas) => fila.push(...respostas),
    limpar: () => {
      pedidos.length = 0;
      fila.length = 0;
      respostaPadrao = null;
    },
    padrao: (resposta) => {
      respostaPadrao = resposta;
    },
    fechar: async () => {
      for (const res of pendentes) res.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
