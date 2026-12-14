// Manifesto das migrations que ESTE código exige no banco.
//
// O runtime não carrega migrations (`migrations: []` em
// runtime-data-source.ts) e nunca as executa. Este arquivo existe só para a
// conferência de inicialização (schema-readiness.ts) saber quais nomes
// precisam estar em `typeorm_migrations` antes de a API aceitar tráfego.
//
// Imports ESTÁTICOS, de propósito: o que vai para o `dist` de produção é
// exatamente esta lista, sem glob em tempo de execução. Um arquivo de
// migration que faltasse quebraria o build, em vez de reduzir a exigência em
// silêncio. O nome vem da própria classe (`name`), o mesmo valor que o
// TypeORM grava na tabela de controle ao aplicar.
//
// MIGRATION NOVA: acrescente a classe aqui, no fim. O teste ao lado
// (required-migrations.spec.ts) reprova uma migration do diretório que não
// esteja no manifesto, e também um nome que não exista no diretório.
import { InitialSchema1788782400000 } from '../migrations/1788782400000-InitialSchema.js';
import { AllowUndefinedPlanPrice1788782450000 } from '../migrations/1788782450000-AllowUndefinedPlanPrice.js';
import { InitialPlanCatalog1788782460000 } from '../migrations/1788782460000-InitialPlanCatalog.js';
import { NotificationJobs1792540800000 } from '../migrations/1792540800000-NotificationJobs.js';
import { PublicBooking1792627200000 } from '../migrations/1792627200000-PublicBooking.js';
import { WebPush1792713600000 } from '../migrations/1792713600000-WebPush.js';
import { AccountsAdministration1792800000000 } from '../migrations/1792800000000-AccountsAdministration.js';
import { TeamAccess1792886400000 } from '../migrations/1792886400000-TeamAccess.js';
import { StaffLogin1792972800000 } from '../migrations/1792972800000-StaffLogin.js';
import { AppointmentPayments1793059200000 } from '../migrations/1793059200000-AppointmentPayments.js';
import { TeamManagerAccess1793145600000 } from '../migrations/1793145600000-TeamManagerAccess.js';
import { CommercialAccess1793232000000 } from '../migrations/1793232000000-CommercialAccess.js';
import { PlatformPortal1793318400000 } from '../migrations/1793318400000-PlatformPortal.js';
import { AppointmentServiceSnapshots1793404800000 } from '../migrations/1793404800000-AppointmentServiceSnapshots.js';
import { ProfessionalCommissions1793491200000 } from '../migrations/1793491200000-ProfessionalCommissions.js';
import { ProfessionalCommissionSettings1793577600000 } from '../migrations/1793577600000-ProfessionalCommissionSettings.js';
import { TenantTestFlag1793664000000 } from '../migrations/1793664000000-TenantTestFlag.js';
import { AdminSecondFactor1793750400000 } from '../migrations/1793750400000-AdminSecondFactor.js';
import { ModularSubscription1793836800000 } from '../migrations/1793836800000-ModularSubscription.js';
import { CatalogItemEdit1793923200000 } from '../migrations/1793923200000-CatalogItemEdit.js';
import { StockEnumValues1794009600000 } from '../migrations/1794009600000-StockEnumValues.js';
import { StockModule1794096000000 } from '../migrations/1794096000000-StockModule.js';
import { ConsumerAuditActions1794182400000 } from '../migrations/1794182400000-ConsumerAuditActions.js';
import { ConsumerIdentity1794268800000 } from '../migrations/1794268800000-ConsumerIdentity.js';
import { ConsumerSharedPhone1794355200000 } from '../migrations/1794355200000-ConsumerSharedPhone.js';
import { SelfServicePasswordReset1794441600000 } from '../migrations/1794441600000-SelfServicePasswordReset.js';
import { SalesEnumValues1794528000000 } from '../migrations/1794528000000-SalesEnumValues.js';
import { SalesModule1794614400000 } from '../migrations/1794614400000-SalesModule.js';
import { PermissionModelEnumValues1794700800000 } from '../migrations/1794700800000-PermissionModelEnumValues.js';
import { PermissionAccessModel1794787200000 } from '../migrations/1794787200000-PermissionAccessModel.js';
import { ApprovalColumns1794873600000 } from '../migrations/1794873600000-ApprovalColumns.js';
import { CashEnumValues1794960000000 } from '../migrations/1794960000000-CashEnumValues.js';
import { CashSessions1795046400000 } from '../migrations/1795046400000-CashSessions.js';
import { ConsumerOptionalContact1795132800000 } from '../migrations/1795132800000-ConsumerOptionalContact.js';
import { TypedSaleEnumValues1795219200000 } from '../migrations/1795219200000-TypedSaleEnumValues.js';
import { TypedSale1795305600000 } from '../migrations/1795305600000-TypedSale.js';
import { SaleDraftEnumValues1795392000000 } from '../migrations/1795392000000-SaleDraftEnumValues.js';
import { SaleDrafts1795478400000 } from '../migrations/1795478400000-SaleDrafts.js';
import { ProductPdvAvailability1795564800000 } from '../migrations/1795564800000-ProductPdvAvailability.js';
import { SaleDraftRequests1795651200000 } from '../migrations/1795651200000-SaleDraftRequests.js';
import { PdvCashRequirement1795737600000 } from '../migrations/1795737600000-PdvCashRequirement.js';
import { WhatsappConsentAuditAction1795824000000 } from '../migrations/1795824000000-WhatsappConsentAuditAction.js';
import { NotificationManualWhatsapp1795910400000 } from '../migrations/1795910400000-NotificationManualWhatsapp.js';

const MIGRATION_CLASSES = [
  InitialSchema1788782400000,
  AllowUndefinedPlanPrice1788782450000,
  InitialPlanCatalog1788782460000,
  NotificationJobs1792540800000,
  PublicBooking1792627200000,
  WebPush1792713600000,
  AccountsAdministration1792800000000,
  TeamAccess1792886400000,
  StaffLogin1792972800000,
  AppointmentPayments1793059200000,
  TeamManagerAccess1793145600000,
  CommercialAccess1793232000000,
  PlatformPortal1793318400000,
  AppointmentServiceSnapshots1793404800000,
  ProfessionalCommissions1793491200000,
  ProfessionalCommissionSettings1793577600000,
  TenantTestFlag1793664000000,
  AdminSecondFactor1793750400000,
  ModularSubscription1793836800000,
  CatalogItemEdit1793923200000,
  StockEnumValues1794009600000,
  StockModule1794096000000,
  ConsumerAuditActions1794182400000,
  ConsumerIdentity1794268800000,
  ConsumerSharedPhone1794355200000,
  SelfServicePasswordReset1794441600000,
  SalesEnumValues1794528000000,
  SalesModule1794614400000,
  PermissionModelEnumValues1794700800000,
  PermissionAccessModel1794787200000,
  ApprovalColumns1794873600000,
  CashEnumValues1794960000000,
  CashSessions1795046400000,
  ConsumerOptionalContact1795132800000,
  TypedSaleEnumValues1795219200000,
  TypedSale1795305600000,
  SaleDraftEnumValues1795392000000,
  SaleDrafts1795478400000,
  ProductPdvAvailability1795564800000,
  SaleDraftRequests1795651200000,
  PdvCashRequirement1795737600000,
  WhatsappConsentAuditAction1795824000000,
  NotificationManualWhatsapp1795910400000,
] as const;

/** Nomes exigidos, na ordem de aplicação. Mesma regra do TypeORM para o nome
 * gravado: `name` da instância ou, na falta, o nome da classe. */
export const REQUIRED_MIGRATIONS: readonly string[] = MIGRATION_CLASSES.map((Migration) => {
  const instancia: { name?: string } = new Migration();
  return instancia.name ?? Migration.name;
});
