// Telefone opcional e CPF/CNPJ do cliente: só afrouxa e acrescenta; o retorno
// recusa com dado que se perderia (QueryRunner falso; contra PostgreSQL real:
// test/consumer-optional-contact.db-e2e-spec.ts).
import { describe, expect, it, vi } from 'vitest';
import type { QueryRunner } from 'typeorm';
import { ConsumerOptionalContact1795132800000, TAX_DOCUMENT_UNIQUE_INDEX } from './1795132800000-ConsumerOptionalContact.js';

function criarQueryRunnerFalso(respostas: unknown[] = []) {
  const query = vi.fn();
  for (const resposta of respostas) query.mockResolvedValueOnce(resposta);
  query.mockResolvedValue(undefined);
  return { query } as unknown as QueryRunner & { query: ReturnType<typeof vi.fn> };
}

const sql = (qr: { query: ReturnType<typeof vi.fn> }) => qr.query.mock.calls.map((c) => String(c[0]).replace(/\s+/g, ' ').trim());

describe('ConsumerOptionalContact1795132800000', () => {
  it('up() afrouxa o telefone (sempre em par), acrescenta o documento e o índice parcial', async () => {
    const qr = criarQueryRunnerFalso();
    await new ConsumerOptionalContact1795132800000().up(qr);
    const [alter, indice] = sql(qr);
    expect(alter).toContain('ALTER COLUMN whatsapp DROP NOT NULL');
    expect(alter).toContain('ALTER COLUMN whatsapp_normalized DROP NOT NULL');
    expect(alter).toContain('ADD COLUMN tax_document varchar(14) NULL');
    expect(alter).toContain('CHECK ((whatsapp IS NULL) = (whatsapp_normalized IS NULL))');
    expect(alter).toContain("CHECK (tax_document ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$')");
    expect(indice).toBe(
      `CREATE UNIQUE INDEX ${TAX_DOCUMENT_UNIQUE_INDEX} ON consumers (tenant_id, tax_document) WHERE tax_document IS NOT NULL AND merged_into_consumer_id IS NULL`,
    );
    expect(alter).not.toMatch(/DROP COLUMN|UPDATE|DELETE/);
  });

  it('down() só volta sem cliente sem telefone e sem documento gravado', async () => {
    const livre = criarQueryRunnerFalso([[{ sem_telefone: 0, com_documento: 0 }]]);
    await new ConsumerOptionalContact1795132800000().down(livre);
    expect(sql(livre).slice(1, 2)).toEqual([`DROP INDEX ${TAX_DOCUMENT_UNIQUE_INDEX}`]);
    expect(sql(livre)[2]).toContain('ALTER COLUMN whatsapp SET NOT NULL');

    for (const contagem of [{ sem_telefone: 1, com_documento: 0 }, { sem_telefone: 0, com_documento: 1 }]) {
      const ocupado = criarQueryRunnerFalso([[contagem]]);
      await expect(new ConsumerOptionalContact1795132800000().down(ocupado)).rejects.toThrow(/só para frente/);
      expect(ocupado.query).toHaveBeenCalledTimes(1);
    }
  });

  it('não declara transaction (o modo vem do runner)', () => {
    const migration = new ConsumerOptionalContact1795132800000() as ConsumerOptionalContact1795132800000 & { transaction?: boolean };
    expect(migration.transaction).toBeUndefined();
  });
});
