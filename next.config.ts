import type { NextConfig } from "next";
import { erroDeApiUrlDePublicacao } from "./src/lib/publicacao/api-url";
import { ENCAMINHAMENTOS_ADMINISTRACAO_ANTIGA } from "./src/lib/administracao/rotas";
import { ENCAMINHAMENTOS_CONTA_ANTIGA } from "./src/lib/conta/rotas";
import { API_BASE_URL } from "./src/lib/config";
import { regrasDeCabecalhos } from "./src/lib/site/cabecalhos";
import { CONFIGURACAO_DE_IMAGENS } from "./src/lib/site/imagens";
import { lerConfiguracaoDoSite } from "./src/lib/site/origem-do-site";

// No build da hospedagem, `NEXT_PUBLIC_API_URL` é obrigatório: ele é
// embutido no JavaScript do navegador e não muda depois do build (ver
// src/lib/publicacao/api-url.ts). Falhar aqui impede publicar um site que
// chamaria `localhost`.
const erroDeApiUrl = erroDeApiUrlDePublicacao(process.env);
if (erroDeApiUrl) {
  throw new Error(erroDeApiUrl);
}

const nextConfig: NextConfig = {
  // Metadados no HTML inicial, sem streaming, em toda página renderizada na
  // requisição (o Next decide pelo User-Agent; `/.*/` vale para todos): o
  // manifest, os ícones e o título já chegam no primeiro HTML, que é o que o
  // navegador lê para instalar o aplicativo. Só vale para página renderizada
  // na requisição; por isso o portal (src/app/portal/layout.tsx) renderiza na
  // requisição. Não atrasa `/agendar/[slug]` nem `/[slug]`: os metadados
  // deles usam a mesma leitura que o layout e a página já esperam.
  //
  // A partir do Next 16.4, mesmo assim os metadados ficam numa fronteira de
  // Suspense dentro de `<div hidden>`, que o React hidrata por último. Uma
  // navegação interna antes disso deixa as tags do <head> órfãs e a página
  // seguinte soma as suas (dois `<link rel="manifest">`, react/react#38155).
  // Por isso as transições de sessão, que podem disparar logo na abertura,
  // trocam o documento inteiro (src/lib/auth/troca-de-documento.ts).
  htmlLimitedBots: /.*/,
  // Otimizador de imagens desligado: nenhuma tela usa `next/image`, e
  // `/_next/image` passa a responder 404 (ver src/lib/site/imagens.ts).
  images: CONFIGURACAO_DE_IMAGENS,
  // Segurança em todas as respostas, `noindex` nas áreas privadas e o
  // service worker sem cache (ver src/lib/site/cabecalhos.ts). Calculado no
  // build: `API_BASE_URL` e `API_PROXY_TARGET` entram na CSP (connect-src), e
  // `IS_PULL_REQUEST` põe `noindex` em toda resposta da pré-visualização.
  async headers() {
    return regrasDeCabecalhos({
      apiBaseUrl: API_BASE_URL,
      destinoProxy: process.env.API_PROXY_TARGET,
      desenvolvimento: process.env.NODE_ENV === "development",
      indexavel: lerConfiguracaoDoSite(process.env).indexavel,
    });
  },
  // O portal da plataforma mora em `/portal`, com entrada própria; os
  // endereços antigos levam para lá (ver src/lib/administracao/rotas.ts). Solicitações, Serviços,
  // Profissionais e Equipe mudaram de endereço (src/lib/conta/rotas.ts).
  async redirects() {
    return [...ENCAMINHAMENTOS_ADMINISTRACAO_ANTIGA, ...ENCAMINHAMENTOS_CONTA_ANTIGA];
  },
};

export default nextConfig;
