import { describe, expect, it } from 'vitest';
import { montarMensagem, PARAMETROS_DO_MODELO, telefoneInternacional } from './notification-messages.js';
import { TIPOS_DE_NOTIFICACAO } from './notification-policy.js';

const DADOS = {
  nomeDoCliente: '  Maria  Aparecida Souza ',
  estabelecimento: ' Estúdio Fictício & Cia ',
  // 10:00 em São Paulo (UTC-3).
  inicio: new Date('2027-03-07T13:00:00.000Z'),
  timezone: 'America/Sao_Paulo',
};

describe('mensagens automáticas', () => {
  it('textos não mudaram (os templates da Meta são criados a partir deles)', () => {
    expect(montarMensagem('CONFIRMATION', DADOS).texto).toBe(
      'Olá, Maria. Seu agendamento no Estúdio Fictício & Cia está confirmado para 07/03/2027 às 10:00. Se precisar mudar, responda esta mensagem.',
    );
    expect(montarMensagem('REMINDER_DAY_BEFORE', DADOS).texto).toBe(
      'Olá, Maria. Lembrete: seu agendamento no Estúdio Fictício & Cia é amanhã, 07/03/2027, às 10:00.',
    );
    expect(montarMensagem('REMINDER_2H', DADOS).texto).toBe(
      'Olá, Maria. Lembrete: seu agendamento no Estúdio Fictício & Cia é hoje, às 10:00.',
    );
  });

  it('parâmetros por posição continuam os mesmos; por nome trazem os mesmos valores', () => {
    const { parametros, parametrosNomeados } = montarMensagem('CONFIRMATION', DADOS);
    expect(parametros).toEqual(['Maria', 'Estúdio Fictício & Cia', '07/03/2027', '10:00']);
    expect(parametrosNomeados).toEqual({
      nome: 'Maria',
      estabelecimento: 'Estúdio Fictício & Cia',
      data: '07/03/2027',
      hora: '10:00',
    });
  });

  it('cada modelo declara exatamente os parâmetros que o seu texto usa, na ordem do texto', () => {
    for (const tipo of TIPOS_DE_NOTIFICACAO) {
      const { texto, parametrosNomeados } = montarMensagem(tipo, DADOS);
      const usados = PARAMETROS_DO_MODELO[tipo];
      const posicoes = usados.map((nome) => texto.indexOf(parametrosNomeados[nome]));
      expect(posicoes.every((p) => p >= 0)).toBe(true);
      expect([...posicoes].sort((a, b) => a - b)).toEqual(posicoes);
      const naoUsados = (Object.keys(parametrosNomeados) as (keyof typeof parametrosNomeados)[]).filter(
        (nome) => !usados.includes(nome),
      );
      for (const nome of naoUsados) expect(texto).not.toContain(parametrosNomeados[nome]);
    }
    expect(PARAMETROS_DO_MODELO.REMINDER_2H).toEqual(['nome', 'estabelecimento', 'hora']);
  });

  it('telefone internacional: só dígitos, 12 ou 13', () => {
    expect(telefoneInternacional('+5511912345678')).toBe('5511912345678');
    expect(telefoneInternacional('+551112345678')).toBe('551112345678');
    expect(telefoneInternacional('+55119')).toBeNull();
    expect(telefoneInternacional(null)).toBeNull();
  });
});
