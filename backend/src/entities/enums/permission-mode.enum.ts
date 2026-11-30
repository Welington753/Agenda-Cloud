// Espelha o enum `permission_mode` do PostgreSQL. `GRANTED` e `DENIED` vêm do
// schema.prisma original: `DENIED` sempre vence sobre `GRANTED` e sobre o
// padrão do papel (ver `MembershipPermissionOverride`, mesma ordem de
// `calcularAcessoEfetivo` em src/lib/access/access-control.ts).
//
// `APPROVAL` ("somente com autorização", migration
// PermissionModelEnumValues1794700800000; docs/plans/permissoes-individuais.md,
// seção 2.4) existe no banco, mas nada o grava nem o lê como concessão nesta
// etapa: as políticas só procuram `GRANTED` (dá) e `DENIED` (tira), então uma
// linha `APPROVAL` vale como não concedida, que é o lado seguro.
export enum PermissionMode {
  GRANTED = 'GRANTED',
  DENIED = 'DENIED',
  APPROVAL = 'APPROVAL',
}
