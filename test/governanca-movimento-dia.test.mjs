// Movimento do dia na Governança, pedido por Paulo em 30/12/2026:
// a pessoa da limpeza, ao chegar de manhã, vê os check-ins do dia
// (quartos que serão ocupados já estão limpos?) e os check-outs do
// dia (o que vai ficar sujo), podendo ver outras datas, com as
// quantidades de check-ins e check-outs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ABA_LIMPEZAS, derivarMovimentoDia } = require('../lib/governanca.js');
const { criarHandler } = require('../api/governanca.js');

const HOJE = new Date(Date.UTC(2026, 11, 30)); // 30/12/2026
const AMANHA = new Date(Date.UTC(2026, 11, 31));

function reserva({ id = 'R1', hospede = 'Hóspede', quarto, adultos = '', criancas = '', checkin, checkout, status = 'Reservado' }) {
  const r = new Array(18).fill('');
  r[0] = id; r[1] = hospede; r[7] = String(quarto);
  r[8] = String(adultos); r[9] = String(criancas);
  r[11] = checkin; r[12] = checkout; r[13] = status;
  return r;
}

function limpeza({ quarto, configuracao = '1 casal', quando, checkoutReferencia = '' }) {
  return ['G1', String(quarto), configuracao, 'limpeza@hotel', quando, checkoutReferencia, ''];
}

const RESERVAS = [
  // Saindo hoje (check-out 30/12): recolher enxoval, ficará sujo.
  reserva({ id: 'S1', hospede: 'Saindo Um', quarto: 2, adultos: 2, criancas: 1, checkin: '27/12/2026', checkout: '30/12/2026' }),
  reserva({ id: 'S2', hospede: 'Saindo Dois', quarto: 3, adultos: 1, criancas: 0, checkin: '28/12/2026', checkout: '30/12/2026' }),
  // Chegando hoje: quarto 3 sujo (saiu outro hoje), quarto 4 limpo,
  // quarto 5 sem registro, quarto 6 ocupado até hoje.
  reserva({ id: 'C1', hospede: 'Chegando Um', quarto: 3, adultos: 2, criancas: 0, checkin: '30/12/2026', checkout: '02/01/2027' }),
  reserva({ id: 'C2', hospede: 'Chegando Dois', quarto: 4, adultos: 1, criancas: 2, checkin: '30/12/2026', checkout: '01/01/2027' }),
  reserva({ id: 'C3', hospede: 'Chegando Três', quarto: 5, adultos: 3, criancas: 0, checkin: '30/12/2026', checkout: '03/01/2027' }),
  reserva({ id: 'O1', hospede: 'Ocupante', quarto: 6, adultos: 2, criancas: 0, checkin: '28/12/2026', checkout: '31/12/2026' }),
  reserva({ id: 'C4', hospede: 'Chegando Quatro', quarto: 6, adultos: 2, criancas: 0, checkin: '31/12/2026', checkout: '02/01/2027' }),
  // Amanhã: uma saída e uma chegada; cancelada não entra.
  reserva({ id: 'S3', hospede: 'Saindo Amanhã', quarto: 7, adultos: 2, criancas: 0, checkin: '29/12/2026', checkout: '31/12/2026' }),
  reserva({ id: 'C5', hospede: 'Chegando Amanhã', quarto: 8, adultos: 1, criancas: 0, checkin: '31/12/2026', checkout: '02/01/2027' }),
  reserva({ id: 'X1', hospede: 'Cancelada', quarto: 9, adultos: 2, criancas: 0, checkin: '30/12/2026', checkout: '30/12/2026', status: 'Cancelado' }),
  reserva({ id: 'X2', hospede: 'No-show', quarto: 10, adultos: 2, criancas: 0, checkin: '30/12/2026', checkout: '31/12/2026', status: 'No-show' }),
];

const LIMPEZAS = [
  limpeza({ quarto: 4, configuracao: '1 casal e 1 solteiro', quando: '2026-12-29T15:00:00.000Z', checkoutReferencia: '29/12/2026' }),
];

test('movimento de hoje: check-outs, check-ins, estados e quantidades', () => {
  const mov = derivarMovimentoDia(RESERVAS, LIMPEZAS, HOJE, HOJE);
  assert.equal(mov.data, '2026-12-30');
  assert.equal(mov.dataBR, '30/12/2026');
  assert.deepEqual(mov.resumo, { totalCheckins: 3, totalCheckouts: 2, chegadasPrecisandoLimpeza: 2 });

  assert.deepEqual(mov.checkouts.map(c => c.quarto), [2, 3]);
  assert.equal(mov.checkouts[0].hospede, 'Saindo Um');
  assert.equal(mov.checkouts[0].adultos, 2);
  assert.equal(mov.checkouts[0].criancas, 1);
  assert.ok(mov.checkouts.every(c => c.ficaraSujo));

  const porQuarto = Object.fromEntries(mov.checkins.map(c => [c.quarto, c]));
  assert.equal(porQuarto[3].estadoLimpeza, 'sujo');
  assert.equal(porQuarto[3].precisaLimpeza, true);
  assert.equal(porQuarto[4].estadoLimpeza, 'limpo');
  assert.equal(porQuarto[4].configuracao, '1 casal e 1 solteiro');
  assert.equal(porQuarto[4].precisaLimpeza, false);
  assert.equal(porQuarto[5].estadoLimpeza, 'sem-registro');
  assert.equal(porQuarto[5].adultos, 3);
  // Cancelada e no-show fora das listas.
  assert.ok(!mov.checkins.some(c => c.quarto === 9 || c.quarto === 10));
  assert.ok(!mov.checkouts.some(c => c.quarto === 9));
});

test('movimento de amanhã e de data sem movimento', () => {
  const amanha = derivarMovimentoDia(RESERVAS, LIMPEZAS, AMANHA, HOJE);
  assert.equal(amanha.dataBR, '31/12/2026');
  assert.deepEqual(amanha.checkouts.map(c => c.quarto), [6, 7]);
  assert.deepEqual(amanha.checkins.map(c => c.quarto), [6, 8]);
  // Quarto 6 ainda ocupado hoje: chegada de amanhã precisa de limpeza
  // depois do check-out.
  assert.equal(amanha.checkins[0].estadoLimpeza, 'ocupado');
  assert.equal(amanha.resumo.totalCheckins, 2);
  assert.equal(amanha.resumo.totalCheckouts, 2);

  const vazio = derivarMovimentoDia(RESERVAS, LIMPEZAS, new Date(Date.UTC(2027, 0, 10)), HOJE);
  assert.deepEqual(vazio.checkins, []);
  assert.deepEqual(vazio.checkouts, []);
  assert.deepEqual(vazio.resumo, { totalCheckins: 0, totalCheckouts: 0, chegadasPrecisandoLimpeza: 0 });
});

// --- API com Sheets e autenticação dublês ---

function criarSheetsFalso() {
  return {
    spreadsheets: {
      get: async () => ({ data: { sheets: [{ properties: { title: 'Base de Reservas' } }, { properties: { title: ABA_LIMPEZAS } }] } }),
      batchUpdate: async () => ({ data: {} }),
      values: {
        get: async ({ range }) => {
          if (range.startsWith('Base de Reservas')) return { data: { values: [['ID'], ...RESERVAS] } };
          return { data: { values: [['ID'], ...LIMPEZAS] } };
        },
        append: async () => ({ data: {} }),
        update: async () => ({ data: {} }),
      },
    },
  };
}

function criarRes() {
  return {
    statusCode: null, corpo: null,
    status(codigo) { this.statusCode = codigo; return this; },
    json(corpo) { this.corpo = corpo; return this; },
    end() { return this; },
    setHeader() {},
  };
}

const autenticarFn = async () => ({ email: 'limpeza@hotel', spreadsheetId: 'planilha-teste' });
const agora = () => new Date('2026-12-30T12:00:00.000Z'); // 09h em Fortaleza

test('API devolve o movimento da data pedida e de hoje por padrão', async () => {
  const handler = criarHandler({ sheets: criarSheetsFalso(), autenticarFn, agora });

  const resHoje = criarRes();
  await handler({ method: 'GET', headers: {}, query: {} }, resHoje);
  assert.equal(resHoje.statusCode, 200);
  assert.equal(resHoje.corpo.data.movimento.data, '2026-12-30');
  assert.equal(resHoje.corpo.data.movimento.resumo.totalCheckins, 3);
  assert.equal(resHoje.corpo.data.movimento.resumo.totalCheckouts, 2);

  const resAmanha = criarRes();
  await handler({ method: 'GET', headers: {}, query: { data: '2026-12-31' } }, resAmanha);
  assert.equal(resAmanha.statusCode, 200);
  assert.equal(resAmanha.corpo.data.movimento.dataBR, '31/12/2026');
  assert.deepEqual(resAmanha.corpo.data.movimento.checkins.map(c => c.quarto), [6, 8]);
});

test('API recusa data inválida com 400 indicando o campo', async () => {
  const handler = criarHandler({ sheets: criarSheetsFalso(), autenticarFn, agora });
  for (const data of ['2026-02-31', '31/02/2026', 'amanhã']) {
    const res = criarRes();
    await handler({ method: 'GET', headers: {}, query: { data } }, res);
    assert.equal(res.statusCode, 400, data);
    assert.equal(res.corpo.campo, 'data');
  }
});

test('tela tem movimento do dia com seletor, painéis e ação de marcar limpo', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('Movimento do dia'));
  assert.ok(html.includes('id="govMovimentoData"'));
  assert.ok(html.includes('mudarDataMovimentoGovernanca(-1)'));
  assert.ok(html.includes('mudarDataMovimentoGovernanca(1)'));
  assert.ok(html.includes('CHECK-OUTS (Recolher Enxoval)'));
  assert.ok(html.includes('CHECK-INS (Preparar quartos)'));
  assert.ok(html.includes('Nenhum check-out para esta data.'));
  assert.ok(html.includes('Nenhum check-in para esta data.'));
  assert.ok(html.includes("marcarQuartoLimpo(${Number(item.quarto)}, 'movimento')"));
  assert.ok(html.includes('escHtml(item.hospede)'), 'nome do hóspede escapado');
  assert.ok(html.includes('gov-mov-grid') && html.includes('minmax(min(320px,100%),1fr)'), 'painéis empilham no celular sem estourar a largura');
});
