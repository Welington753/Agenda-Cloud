// Configuração de imagens do next.config.ts (fonte única; testada em
// imagens.test.ts e, servida de verdade, em
// tests/browser/portal-instalavel-flow.spec.ts).
//
// O otimizador de imagens do Next (`/_next/image`) fica DESLIGADO. Nenhuma
// tela usa `next/image`: ícones, a imagem de compartilhamento e o manifest
// são rotas próprias (`ImageResponse`) ou arquivos de `public/`, servidos
// como estão. Ligado por padrão, o otimizador só expunha um endpoint a mais
// em produção, que processa imagens com o `sharp` (vetor do aviso
// GHSA-2464-fhr4-w9xw). Com `unoptimized`, `/_next/image` responde 404 no
// `next start` (conferido na 16.4.6).
//
// Para usar `next/image` um dia: religar aqui de propósito, com revisão de
// segurança e sem `remotePatterns` abertos.
export const CONFIGURACAO_DE_IMAGENS = { unoptimized: true } as const;
