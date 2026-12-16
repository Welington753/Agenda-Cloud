-- Papel somente leitura do backup automático do piloto (lote B1).
--
-- EXIGE AUTORIZAÇÃO EXPLÍCITA DO RESPONSÁVEL. É uma escrita de configuração
-- no banco do piloto, não uma migration. Roteiro:
-- docs/runbooks/backup-piloto-automatico.md, seção 3.4.
--
-- Rodar pelo psql, com a URL DIRETA do dono do banco (o papel que aplica as
-- migrations, `neondb_owner` no Neon) e sslmode=verify-full. Nunca pelo
-- editor SQL do console, que guarda a senha no histórico, e nunca criar o
-- papel pela tela "Roles" do Neon (entraria em neon_superuser).
--
-- A senha é digitada no \password, nunca escrita aqui nem em log.
--
-- O mesmo arquivo é aplicado pelo teste com as migrations reais
-- (backend/test/backup-migrations.backup-e2e-spec.ts), que troca só a linha
-- do \password por um ALTER ROLE com senha aleatória.

CREATE ROLE agenda_backup WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
\password agenda_backup
GRANT CONNECT ON DATABASE neondb TO agenda_backup;
GRANT USAGE ON SCHEMA public TO agenda_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO agenda_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO agenda_backup;
-- Tabelas e sequências que migrations FUTURAS criarem, enquanto o papel que
-- migra for neondb_owner. Sem isso, o backup para com ERR_PAPEL_NAO_LE_TUDO
-- (nunca gera um backup incompleto).
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public GRANT SELECT ON TABLES TO agenda_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public GRANT SELECT ON SEQUENCES TO agenda_backup;
ALTER ROLE agenda_backup SET default_transaction_read_only = on;
