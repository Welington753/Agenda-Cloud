// Tenant-owned. Espelha `Consumidor` em src/lib/types.ts. Mesmo telefone pode
// existir em tenants diferentes — isolamento é por tenant + telefone
// normalizado, nunca telefone sozinho.
import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { generateId } from './common/generate-id.js';
import type { Appointment } from './appointment.entity.js';
import type { Tenant } from './tenant.entity.js';

@Entity('consumers')
@Unique('uq_consumers_tenant_id', ['tenantId', 'id'])
export class Consumer {
  @PrimaryColumn({ type: 'varchar', length: 30 })
  id!: string;

  @BeforeInsert()
  assignId(): void {
    this.id ??= generateId();
  }

  // Sem índice avulso aqui — a unicidade composta (tenantId, id) já cobre
  // `WHERE tenant_id = $1` pelo prefixo esquerdo. O mesmo telefone pode ter
  // mais de um cadastro no estabelecimento (migration ConsumerSharedPhone).
  @Column({ type: 'varchar', length: 30 })
  tenantId!: string;

  @Column({ type: 'varchar' })
  name!: string;

  // Opcional desde ConsumerOptionalContact (cadastro rápido do Balcão só com
  // o nome); `whatsapp` e `whatsappNormalized` são nulos sempre juntos.
  @Column({ type: 'varchar', nullable: true })
  whatsapp!: string | null;

  // Índice cross-tenant deliberado (não lidera com tenant_id): suporta a
  // busca de plataforma "este telefone já foi usado, em qual tenant?" — uso
  // de Master, não do estabelecimento. Herdado do mapeamento original
  // (schema.prisma já tinha os dois índices separados).
  @Index('idx_consumers_whatsapp_normalized')
  @Column({ type: 'varchar', nullable: true })
  whatsappNormalized!: string | null;

  /** CPF ou CNPJ normalizado (consumers/consumer-tax-document.ts); opcional. */
  @Column({ type: 'varchar', length: 14, nullable: true })
  taxDocument!: string | null;

  @Column({ type: 'varchar', nullable: true })
  email?: string;

  @Column({ type: 'int', default: 0 })
  totalVisits!: number;

  @Column({ type: 'int', default: 0 })
  totalNoShows!: number;

  @Column({ type: 'timestamptz', precision: 3, nullable: true })
  lastServedAt?: Date;

  @Column({ type: 'timestamptz', precision: 3, nullable: true })
  nextAppointmentAt?: Date;

  @CreateDateColumn({ type: 'timestamptz', precision: 3 })
  createdAt!: Date;

  @ManyToOne('Tenant', (tenant: Tenant) => tenant.consumers, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'tenant_id', foreignKeyConstraintName: 'fk_consumers_tenant' })
  tenant!: Tenant;

  @OneToMany('Appointment', (appointment: Appointment) => appointment.consumer)
  appointments!: Appointment[];
}
