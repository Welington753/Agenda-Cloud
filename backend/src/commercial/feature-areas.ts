// Recurso do plano que cada área da sessão usa (as áreas são as de
// accounts/tenant-effective-access.ts). O mesmo recurso que a rota da área
// confere em `PoliticaDeAcesso.recurso`; sem recurso, a área é núcleo de
// todo plano (serviços, visão geral, avisos).
//
// Só serve para a tela esconder o que voltaria recusado: a rota confere de
// novo a cada requisição.
import { FeatureKey } from '../entities/enums/feature-key.enum.js';

/** Áreas de nova venda: pedem os dois adicionais (VENDAS exige ESTOQUE). */
export const NEW_SALE_AREAS: readonly string[] = [
  'VENDAS_NOVA',
  'VENDAS_DIGITAR',
  'VENDAS_ALTERAR_PRECO',
  'VENDAS_ALTERAR_PRECO_COM_AUTORIZACAO',
];

/** Manutenção das vendas já registradas: sem recurso, mas só aparecem com
 * VENDAS ligado ou com alguma venda no estabelecimento (session-areas.ts). */
export const SALES_MAINTENANCE_AREAS: readonly string[] = [
  'VENDAS_HISTORICO',
  'VENDAS_VER_TODAS',
  'VENDAS_RECEBER',
  'VENDAS_RECEBER_OUTRAS',
  'VENDAS_CANCELAR',
  'VENDAS_ESTORNAR_RECEBIMENTO',
  // Autorização pontual (etapa 4): as mesmas manutenções, pedidas a outra pessoa.
  'VENDAS_CANCELAR_COM_AUTORIZACAO',
  'VENDAS_ESTORNAR_RECEBIMENTO_COM_AUTORIZACAO',
];

/** Todos os recursos que a área exige (a nova venda pede dois). */
export function areaFeatures(area: string): FeatureKey[] {
  if (NEW_SALE_AREAS.includes(area)) return [FeatureKey.VENDAS, FeatureKey.ESTOQUE];
  if (SALES_MAINTENANCE_AREAS.includes(area)) return [];
  const recurso = areaFeature(area);
  return recurso ? [recurso] : [];
}

export function areaFeature(area: string): FeatureKey | null {
  if (NEW_SALE_AREAS.includes(area)) return FeatureKey.VENDAS;
  if (SALES_MAINTENANCE_AREAS.includes(area)) return null;
  // As próprias comissões pedem os dois recursos; o menu usa o de comissões.
  if (area === 'AGENDA_PROPRIA_COMISSOES' || area.startsWith('COMISSOES_')) return FeatureKey.COMISSOES;
  if (area.startsWith('AGENDA_PROPRIA_')) return FeatureKey.EQUIPE;
  if (area.startsWith('AGENDA_') || area.startsWith('SOLICITACOES_') || area === 'DISPONIBILIDADE') {
    return FeatureKey.AGENDA;
  }
  if (area.startsWith('RECEBIMENTOS_')) return FeatureKey.PAGAMENTOS;
  if (area.startsWith('CLIENTES_')) return FeatureKey.CONSUMIDORES;
  if (area.startsWith('PROFISSIONAIS_')) return FeatureKey.PROFISSIONAIS;
  if (area === 'AGENDAMENTO_ONLINE') return FeatureKey.AGENDAMENTO_PUBLICO;
  if (area === 'EQUIPE') return FeatureKey.EQUIPE;
  if (area.startsWith('ESTOQUE_')) return FeatureKey.ESTOQUE;
  return null;
}

/** Recursos ligados para o estabelecimento: os do plano, com as exceções
 * gravadas por estabelecimento (`tenant_feature_overrides`). */
export const ENABLED_FEATURES_SQL = `SELECT f.key::text AS key FROM features f
  WHERE COALESCE(
    (SELECT o.enabled FROM tenant_feature_overrides o WHERE o.tenant_id = $1 AND o.feature_id = f.id),
    EXISTS (SELECT 1 FROM tenants t JOIN plan_features pf ON pf.plan_id = t.plan_id
      WHERE t.id = $1 AND pf.feature_id = f.id)
  )`;
