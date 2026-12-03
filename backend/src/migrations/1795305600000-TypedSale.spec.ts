// Venda digitada: só acrescenta e afrouxa; gatilhos reescritos com a regra
// por tipo; o retorno recusa com venda digitada ou permissão gravada
// (QueryRunner falso; contra PostgreSQL real: test/typed-sale.db-e2e-spec.ts).
import { describe, expect, it, vi } from 'vitest';
import type { QueryRunner } from 'typeorm';
import { TypedSale1795305600000 } from './1795305600000-TypedSale.js';
import { TypedSaleEnumValues1795219200000 } from './1795219200000-TypedSaleEnumValues.js';

function criarQueryRunnerFalso(respostas: unknown[] = []) {
  const query = vi.fn();
  for (const resposta of respostas) query.mockResolvedValueOnce(resposta);
  query.mockResolvedValue(undefined);
  return { query } as unknown as QueryRunner & { query: ReturnType<typeof vi.fn> };
}

const sql = (qr: { query: ReturnType<typeof vi.fn> }) => qr.query.mock.calls.map((c) => String(c[0]).replace(/\s+/g, ' ').trim());

describe('TypedSaleEnumValues1795219200000', () => {
  it('up() só acrescenta VENDAS_DIGITAR ao enum; down() não desfaz', async () => {
    const qr = criarQueryRunnerFalso();
    await new TypedSaleEnumValues1795219200000().up(qr);
    expect(sql(qr)).toEqual(["ALTER TYPE permission ADD VALUE IF NOT EXISTS 'VENDAS_DIGITAR'"]);
    const volta = criarQueryRunnerFalso();
    await new TypedSaleEnumValues1795219200000().down();
    expect(volta.query).not.toHaveBeenCalled();
  });
});

describe('TypedSale1795305600000', () => {
  it('up() acrescenta o tipo (padrão PRODUTOS), afrouxa produto e baixa da linha e amarra cada tipo às colunas', async () => {
    const qr = criarQueryRunnerFalso();
    await new TypedSale1795305600000().up(qr);
    const [vendas, itens, ...funcoes] = sql(qr);
    expect(vendas).toContain("ADD COLUMN kind varchar(10) NOT NULL DEFAULT 'PRODUTOS'");
    expect(vendas).toContain("CHECK (kind IN ('PRODUTOS', 'DIGITADA'))");
    expect(itens).toContain("ADD COLUMN kind varchar(10) NOT NULL DEFAULT 'PRODUTOS'");
    expect(itens).toContain('ALTER COLUMN product_id DROP NOT NULL');
    expect(itens).toContain('ALTER COLUMN stock_movement_id DROP NOT NULL');
    expect(itens).toContain("kind = 'DIGITADA' AND product_id IS NULL AND stock_movement_id IS NULL AND suggested_price_cents IS NULL");
    expect(itens).toContain("quantity_milli = 1000 AND unit = 'UN' AND position = 1");
    expect(`${vendas} ${itens}`).not.toMatch(/DROP COLUMN|UPDATE |DELETE/);
    expect(funcoes).toHaveLength(3);
    expect(funcoes[0]).toContain('CREATE OR REPLACE FUNCTION sale_items_movement()');
    expect(funcoes[0]).toContain('ck_sale_items_kind_match');
    expect(funcoes[1]).toContain('OR NEW.kind <> OLD.kind');
    expect(funcoes[2]).toContain("IF venda.kind = 'DIGITADA' THEN");
    expect(funcoes[2]).toContain('IF itens <> 1 OR soma <> venda.total_cents OR saidas <> 0 OR estornos <> 0 THEN');
  });

  it('down() só volta sem venda digitada e sem VENDAS_DIGITAR gravada, e restaura os gatilhos de antes', async () => {
    const livre = criarQueryRunnerFalso([[{ digitadas: 0, permissoes: 0 }]]);
    await new TypedSale1795305600000().down(livre);
    const passos = sql(livre);
    expect(passos[1]).toContain('CREATE OR REPLACE FUNCTION sale_items_movement()');
    expect(passos[1]).not.toContain('kind_match');
    expect(passos[2]).not.toContain('NEW.kind');
    expect(passos[3]).not.toContain('DIGITADA');
    expect(passos[4]).toContain('ALTER COLUMN product_id SET NOT NULL');
    expect(passos[5]).toContain('ALTER TABLE sales DROP CONSTRAINT ck_sales_kind, DROP COLUMN kind');

    for (const contagem of [{ digitadas: 1, permissoes: 0 }, { digitadas: 0, permissoes: 1 }]) {
      const ocupado = criarQueryRunnerFalso([[contagem]]);
      await expect(new TypedSale1795305600000().down(ocupado)).rejects.toThrow(/só para frente/);
      expect(ocupado.query).toHaveBeenCalledTimes(1);
    }
  });

  it('não declara transaction (o modo vem do runner)', () => {
    const migration = new TypedSale1795305600000() as TypedSale1795305600000 & { transaction?: boolean };
    expect(migration.transaction).toBeUndefined();
  });
});
