import { describe, expect, it } from 'vitest';
import { createECDH } from 'node:crypto';
import { validateEnv } from './env.validation.js';
import { gerarChavesVapid } from '../../scripts/vapid-keys.mjs';

const CONFIG_VALIDA = {
  NODE_ENV: 'test',
  PORT: '3001',
  DATABASE_URL: 'postgresql://user:pass@host:5432/db',
  DIRECT_URL: 'postgresql://user:pass@host:5432/db',
  FRONTEND_URL: 'http://localhost:3000',
};

/** Chave fictícia (32 bytes fixos), só de teste. */
const CHAVE_FICTICIA = Buffer.alloc(32, 7).toString('base64');
const SEGUNDO_FATOR = {
  PLATFORM_2FA_ENFORCEMENT: 'optional',
  PLATFORM_TOTP_KEYS: `1:${CHAVE_FICTICIA}`,
  PLATFORM_TOTP_KEY_CURRENT: '1',
};

describe('validateEnv', () => {
  it('aceita configuração completa e válida', () => {
    const config = validateEnv(CONFIG_VALIDA);
    expect(config.PORT).toBe(3001);
    expect(config.DATABASE_URL).toBe(CONFIG_VALIDA.DATABASE_URL);
  });

  it('usa 3001 como porta padrão quando PORT está ausente', () => {
    const { PORT: _porta, ...semPorta } = CONFIG_VALIDA;
    const config = validateEnv(semPorta);
    expect(config.PORT).toBe(3001);
  });

  it('lança erro explícito quando DATABASE_URL está ausente', () => {
    const { DATABASE_URL: _url, ...semDatabaseUrl } = CONFIG_VALIDA;
    expect(() => validateEnv(semDatabaseUrl)).toThrow(/DATABASE_URL/);
  });

  it('lança erro explícito quando DIRECT_URL está ausente', () => {
    const { DIRECT_URL: _url, ...semDirectUrl } = CONFIG_VALIDA;
    expect(() => validateEnv(semDirectUrl)).toThrow(/DIRECT_URL/);
  });

  it('lança erro explícito quando FRONTEND_URL está ausente', () => {
    const { FRONTEND_URL: _url, ...semFrontendUrl } = CONFIG_VALIDA;
    expect(() => validateEnv(semFrontendUrl)).toThrow(/FRONTEND_URL/);
  });

  it('lança erro explícito quando FRONTEND_URL não é uma URL válida', () => {
    expect(() =>
      validateEnv({ ...CONFIG_VALIDA, FRONTEND_URL: 'nao-e-uma-url' }),
    ).toThrow(/FRONTEND_URL/);
  });

  it('lança erro explícito quando DATABASE_URL não é uma connection string postgres', () => {
    expect(() =>
      validateEnv({ ...CONFIG_VALIDA, DATABASE_URL: 'mysql://user:pass@host/db' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('nunca inclui o valor recebido na mensagem de erro (nenhuma credencial vaza)', () => {
    const urlComSenha = 'postgresql://user:senha-super-secreta@host:5432/db';
    try {
      validateEnv({ ...CONFIG_VALIDA, DATABASE_URL: 'invalida', DIRECT_URL: urlComSenha });
      throw new Error('deveria ter lançado');
    } catch (erro) {
      const mensagem = (erro as Error).message;
      expect(mensagem).not.toContain('senha-super-secreta');
      expect(mensagem).not.toContain(urlComSenha);
      expect(mensagem).not.toContain('invalida');
      expect(mensagem).toContain('DATABASE_URL');
    }
  });
});

describe('validateEnv — TLS do PostgreSQL', () => {
  it.each([
    'postgresql://u:p@host/db?sslmode=disable',
    'postgresql://u:p@host/db?sslmode=no-verify',
    'postgresql://u:p@host/db?sslmode=allow',
    'postgresql://u:p@host/db?sslmode=require&uselibpqcompat=true',
    'postgresql://u:p@host/db?ssl=false',
    'postgresql://u:p@host/db?ssl=0',
  ])('recusa URL que desliga ou afrouxa a verificação de certificado (%s)', (url) => {
    expect(() => validateEnv({ ...CONFIG_VALIDA, DATABASE_URL: url })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...CONFIG_VALIDA, DIRECT_URL: url })).toThrow(/DIRECT_URL/);
  });

  it.each([
    'postgresql://u:p@host/db',
    'postgresql://u:p@host/db?sslmode=verify-full',
    'postgresql://u:p@host/db?sslmode=require&channel_binding=require',
  ])('aceita URL que mantém a verificação (%s)', (url) => {
    expect(() => validateEnv({ ...CONFIG_VALIDA, DATABASE_URL: url, DIRECT_URL: url })).not.toThrow();
  });
});

describe('validateEnv — hospedagem', () => {
  const PRODUCAO = {
    ...CONFIG_VALIDA,
    NODE_ENV: 'production',
    FRONTEND_URL: 'https://app.exemplo.test',
    ...SEGUNDO_FATOR,
  };

  it('HOST é opcional e, quando presente, só IP literal', () => {
    expect(validateEnv(CONFIG_VALIDA).HOST).toBeUndefined();
    expect(validateEnv({ ...CONFIG_VALIDA, HOST: '0.0.0.0' }).HOST).toBe('0.0.0.0');
    expect(() => validateEnv({ ...CONFIG_VALIDA, HOST: 'localhost' })).toThrow(/HOST/);
  });

  it('CLIENT_IP_SOURCE padrão é socket e só aceita valores conhecidos', () => {
    expect(validateEnv(CONFIG_VALIDA).CLIENT_IP_SOURCE).toBe('socket');
    expect(validateEnv({ ...CONFIG_VALIDA, CLIENT_IP_SOURCE: 'cf-connecting-ip' }).CLIENT_IP_SOURCE).toBe(
      'cf-connecting-ip',
    );
    for (const valor of ['x-forwarded-for', 'true', '1']) {
      expect(() => validateEnv({ ...CONFIG_VALIDA, CLIENT_IP_SOURCE: valor })).toThrow(/CLIENT_IP_SOURCE/);
    }
  });

  it('API_PROXY_SECRET é opcional e, quando presente, tem tamanho mínimo', () => {
    expect(validateEnv(CONFIG_VALIDA).API_PROXY_SECRET).toBeUndefined();
    const valido = 'x'.repeat(32);
    expect(
      validateEnv({ ...CONFIG_VALIDA, API_PROXY_SECRET: valido })
        .API_PROXY_SECRET,
    ).toBe(valido);
    for (const valor of ['', 'curto', 'x'.repeat(31)]) {
      expect(() =>
        validateEnv({ ...CONFIG_VALIDA, API_PROXY_SECRET: valor }),
      ).toThrow(/API_PROXY_SECRET/);
    }
  });

  it('a mensagem de erro nunca ecoa o segredo do proxy', () => {
    const curto = 'segredo-curto-123';
    expect(() =>
      validateEnv({ ...CONFIG_VALIDA, API_PROXY_SECRET: curto }),
    ).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(curto) }),
    );
  });

  it('em production, FRONTEND_URL precisa ser origem HTTPS exata', () => {
    expect(validateEnv(PRODUCAO).FRONTEND_URL).toBe('https://app.exemplo.test');
    for (const url of ['http://app.exemplo.test', 'https://app.exemplo.test/', 'https://app.exemplo.test/conta']) {
      expect(() => validateEnv({ ...PRODUCAO, FRONTEND_URL: url })).toThrow(/FRONTEND_URL/);
    }
  });

  it('fora de production, FRONTEND_URL local em HTTP continua aceito', () => {
    expect(validateEnv(CONFIG_VALIDA).FRONTEND_URL).toBe('http://localhost:3000');
  });
});

describe('validateEnv — Web Push (VAPID)', () => {
  // Par do gerador (chave privada sempre com 32 bytes): `getPrivateKey()`
  // direto falhava em ~1/256 execuções.
  const chaves = gerarChavesVapid();
  const VAPID = {
    WEB_PUSH_VAPID_PUBLIC_KEY: chaves.publicKey,
    WEB_PUSH_VAPID_PRIVATE_KEY: chaves.privateKey,
    WEB_PUSH_SUBJECT: 'mailto:suporte@exemplo.test',
  };

  it('ausente: sobe com o push desligado; completo e coerente: aceito', () => {
    expect(validateEnv(CONFIG_VALIDA).WEB_PUSH_VAPID_PRIVATE_KEY).toBeUndefined();
    expect(validateEnv({ ...CONFIG_VALIDA, ...VAPID }).WEB_PUSH_VAPID_PUBLIC_KEY).toBe(VAPID.WEB_PUSH_VAPID_PUBLIC_KEY);
  });

  it('incompleto ou par trocado derruba a inicialização sem ecoar a chave privada', () => {
    const { WEB_PUSH_SUBJECT: _semContato, ...semContato } = VAPID;
    expect(() => validateEnv({ ...CONFIG_VALIDA, ...semContato })).toThrow(/WEB_PUSH_VAPID_PRIVATE_KEY/);
    const outro = createECDH('prime256v1');
    outro.generateKeys();
    const trocado = { ...VAPID, WEB_PUSH_VAPID_PUBLIC_KEY: outro.getPublicKey().toString('base64url') };
    expect(() => validateEnv({ ...CONFIG_VALIDA, ...trocado })).toThrow(/WEB_PUSH_VAPID_PUBLIC_KEY/);
    try {
      validateEnv({ ...CONFIG_VALIDA, ...trocado });
    } catch (erro) {
      expect(String(erro)).not.toContain(VAPID.WEB_PUSH_VAPID_PRIVATE_KEY);
    }
  });
});

describe('validateEnv — e-mail transacional', () => {
  const BREVO = {
    EMAIL_PROVIDER: 'brevo',
    EMAIL_API_KEY: 'chave-secreta-de-teste',
    EMAIL_FROM: 'nao-responda@exemplo.test',
  };

  it('sem configuração, o envio fica desligado (none), nunca simulado', () => {
    expect(validateEnv(CONFIG_VALIDA).EMAIL_PROVIDER).toBe('none');
    expect(validateEnv({ ...CONFIG_VALIDA, ...BREVO }).EMAIL_PROVIDER).toBe('brevo');
  });

  it('provedor sem chave ou remetente derruba a inicialização sem ecoar a chave', () => {
    expect(() => validateEnv({ ...CONFIG_VALIDA, EMAIL_PROVIDER: 'resend' })).toThrow(/EMAIL_API_KEY/);
    expect(() => validateEnv({ ...CONFIG_VALIDA, ...BREVO, EMAIL_FROM: 'sem-arroba' })).toThrow(/EMAIL_FROM/);
    expect(() => validateEnv({ ...CONFIG_VALIDA, ...BREVO, EMAIL_PROVIDER: 'smtp' })).toThrow(/EMAIL_PROVIDER/);
    try {
      validateEnv({ ...CONFIG_VALIDA, ...BREVO, EMAIL_FROM: 'sem-arroba' });
    } catch (erro) {
      expect(String(erro)).not.toContain(BREVO.EMAIL_API_KEY);
    }
  });

  it('endereço alternativo da API só fora de production (caixa local de teste)', () => {
    const local = { ...BREVO, EMAIL_API_BASE_URL: 'http://127.0.0.1:3025' };
    expect(validateEnv({ ...CONFIG_VALIDA, ...local }).EMAIL_API_BASE_URL).toBe(local.EMAIL_API_BASE_URL);
    expect(() =>
      validateEnv({ ...CONFIG_VALIDA, ...SEGUNDO_FATOR, ...local, NODE_ENV: 'production', FRONTEND_URL: 'https://app.exemplo.test' }),
    ).toThrow(/EMAIL_API_BASE_URL/);
  });
});

describe('validateEnv — segundo fator das contas de plataforma', () => {
  const PRODUCAO = { ...CONFIG_VALIDA, NODE_ENV: 'production', FRONTEND_URL: 'https://app.exemplo.test' };

  it('em production, fase e chaves são obrigatórias, sem padrão', () => {
    expect(() => validateEnv(PRODUCAO)).toThrow(/PLATFORM_2FA_ENFORCEMENT/);
    expect(() => validateEnv(PRODUCAO)).toThrow(/PLATFORM_TOTP_KEYS/);
    expect(validateEnv({ ...PRODUCAO, ...SEGUNDO_FATOR }).PLATFORM_2FA_ENFORCEMENT).toBe('optional');
    expect(validateEnv({ ...PRODUCAO, ...SEGUNDO_FATOR, PLATFORM_2FA_ENFORCEMENT: 'required' }).PLATFORM_2FA_ENFORCEMENT).toBe('required');
  });

  it('não existe fase que desligue o segundo fator', () => {
    for (const fase of ['off', 'disabled', 'none', '']) {
      expect(() => validateEnv({ ...CONFIG_VALIDA, PLATFORM_2FA_ENFORCEMENT: fase })).toThrow(/PLATFORM_2FA_ENFORCEMENT/);
    }
  });

  it('fora de production as chaves são opcionais, mas inválidas derrubam a inicialização sem ecoar o valor', () => {
    expect(() => validateEnv(CONFIG_VALIDA)).not.toThrow();
    const curta = Buffer.alloc(16, 1).toString('base64');
    for (const problema of [
      { PLATFORM_TOTP_KEYS: `1:${curta}`, PLATFORM_TOTP_KEY_CURRENT: '1' },
      { PLATFORM_TOTP_KEYS: `1:${CHAVE_FICTICIA}`, PLATFORM_TOTP_KEY_CURRENT: '2' },
      { PLATFORM_TOTP_KEYS: `1:${CHAVE_FICTICIA}` },
      { PLATFORM_TOTP_KEYS: `1:${CHAVE_FICTICIA},1:${CHAVE_FICTICIA}`, PLATFORM_TOTP_KEY_CURRENT: '1' },
      { PLATFORM_TOTP_KEYS: 'chave-sem-versao', PLATFORM_TOTP_KEY_CURRENT: '1' },
    ]) {
      let mensagem = '';
      try {
        validateEnv({ ...CONFIG_VALIDA, ...problema });
      } catch (erro) {
        mensagem = (erro as Error).message;
      }
      expect(mensagem).toMatch(/PLATFORM_TOTP_KEYS/);
      expect(mensagem).not.toContain(CHAVE_FICTICIA);
      expect(mensagem).not.toContain(curta);
    }
  });

  it('aceita rotação: várias versões e a atual entre elas', () => {
    const outra = Buffer.alloc(32, 9).toString('base64');
    expect(() =>
      validateEnv({ ...CONFIG_VALIDA, PLATFORM_TOTP_KEYS: `1:${CHAVE_FICTICIA},2:${outra}`, PLATFORM_TOTP_KEY_CURRENT: '2' }),
    ).not.toThrow();
  });
});
