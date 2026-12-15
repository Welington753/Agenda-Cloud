// Gera UM par de chaves VAPID (P-256) para o Web Push, só com `node:crypto`.
//
// Uso: `npm run push:generate-vapid-keys` (na pasta backend). Imprime as
// três linhas para colar nas variáveis de ambiente da API — NUNCA no
// frontend, no repositório ou em log compartilhado. Gere uma vez e guarde:
// trocar o par depois invalida todas as inscrições (cada aparelho precisa
// ativar de novo). Só gera um par NOVO: não lê nem altera chave existente.
import { gerarChavesVapid } from './vapid-keys.mjs';

const chaves = gerarChavesVapid();
process.stdout.write(
  [
    `WEB_PUSH_VAPID_PUBLIC_KEY=${chaves.publicKey}`,
    `WEB_PUSH_VAPID_PRIVATE_KEY=${chaves.privateKey}`,
    'WEB_PUSH_SUBJECT=mailto:troque-pelo-seu-email@exemplo.com',
    '',
  ].join('\n'),
);
