// Governança aprovada por Paulo em 30/12/2026: quarto sujo sozinho no
// check-out; ao arrumar, a limpeza marca limpo informando a
// configuração da arrumação (lista fechada); recepção vê rápido
// limpo/sujo/ocupado e a arrumação de cada limpo, com quem e quando.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  CONFIGURACOES,
  ABA_LIMPEZAS,
  normalizarConfiguracao,
  validarLimpeza,
  derivarEstadosQuartos,
  resumirEstados,
} = require('../lib/governanca.js');
const { criarHandler } = require('../api/governanca.js');

const HOJE = new Date(Date.UTC(2026, 11, 30)); // 30/12/2026

// Linha de reserva no formato da planilha (A:R).
function reserva({ id = 'R1', hospede = 'Hóspede', quarto, checkin, checkout, status = 'Reservado' }) {
  const r = new Array(18).fill('');
  r[0] = id; r[1] = hospede; r[7] = String(quarto);
  r[11] = checkin; r[12] = checkout; r[13] = status;
  return r;
}

function limpeza({ quarto, configuracao = '1 casal', quem = 'limpeza@hotel', quando, checkoutReferencia = '', reservaReferencia = '' }) {
  return ['G1', String(quarto), configuracao, quem, quando, checkoutReferencia, reservaReferencia];
}

test('configurações são exatamente a lista fechada aprovada', () => {
  assert.deepEqual([...CONFIGURACOES], [
    '1 solteiro', '2 solteiros', '3 solteiros', '4 solteiros',
    '5 solteiros', '6 solteiros', '1 casal', '2 casais',
    '1 casal e 1 solteiro', '1 casal e 2 solteiros', '1 casal e 3 solteiros',
  ]);
  assert.equal(normalizarConfiguracao('  1 CASAL e 2   solteiros '), '1 casal e 2 solteiros');
  assert.equal(normalizarConfiguracao('1 beliche'), null);
  assert.equal(validarLimpeza({ quarto: 1, configuracao: '2 casais' }).length, 0);
  assert.equal(validarLimpeza({ quarto: 1, configuracao: 'king' })[0].campo, 'configuracao');
  assert.equal(validarLimpeza({ quarto: 13, configuracao: '1 casal' })[0].campo, 'quarto');
  assert.equal(validarLimpeza({ quarto: 1 })[0].campo, 'configuracao');
});

test('estados derivados: ocupado, sujo no check-out, limpo com configuração, sem registro', () => {
  const reservas = [
    reserva({ quarto: 1, checkin: '28/12/2026', checkout: '02/01/2027' }), // ocupado
    reserva({ quarto: 2, checkin: '27/12/2026', checkout: '30/12/2026' }), // sujo hoje
    reserva({ quarto: 3, checkin: '26/12/2026', checkout: '29/12/2026' }), // limpo depois
    reserva({ quarto: 4, checkin: '26/12/2026', checkout: '29/12/2026' }), // limpeza antiga
    reserva({ quarto: 6, checkin: '27/12/2026', checkout: '29/12/2026' }), // sujo + chegada hoje
    reserva({ id: 'R6b', quarto: 6, checkin: '30/12/2026', checkout: '02/01/2027' }),
    reserva({ quarto: 7, checkin: '27/12/2026', checkout: '29/12/2026' }), // limpo + chegada hoje
    reserva({ id: 'R7b', quarto: 7, checkin: '30/12/2026', checkout: '02/01/2027' }),
    reserva({ quarto: 8, checkin: '26/12/2026', checkout: '29/12/2026', status: 'Cancelado' }),
  ];
  const limpezas = [
    limpeza({ quarto: 3, configuracao: '1 casal e 1 solteiro', quando: '2026-12-29T15:00:00.000Z', checkoutReferencia: '29/12/2026' }),
    limpeza({ quarto: 4, quando: '2026-12-20T15:00:00.000Z', checkoutReferencia: '20/12/2026' }),
    limpeza({ quarto: 7, configuracao: '2 solteiros', quando: '2026-12-29T16:00:00.000Z', checkoutReferencia: '29/12/2026' }),
  ];
  const quartos = derivarEstadosQuartos(reservas, limpezas, HOJE);
  const porQuarto = Object.fromEntries(quartos.map(q => [q.quarto, q]));

  assert.equal(quartos.length, 20);
  assert.equal(porQuarto[1].estado, 'ocupado');
  assert.equal(porQuarto[2].estado, 'sujo');
  assert.equal(porQuarto[2].ultimoCheckout.data, '30/12/2026');
  assert.equal(porQuarto[3].estado, 'limpo');
  assert.equal(porQuarto[3].limpeza.configuracao, '1 casal e 1 solteiro');
  assert.equal(porQuarto[3].limpeza.quem, 'limpeza@hotel');
  // Limpeza de antes do último check-out não conta: volta a ficar sujo.
  assert.equal(porQuarto[4].estado, 'sujo');
  assert.equal(porQuarto[5].estado, 'sem-registro');
  assert.equal(porQuarto[6].estado, 'sujo');
  assert.ok(porQuarto[6].chegadaHoje, 'recepção vê a chegada de hoje no quarto sujo');
  assert.equal(porQuarto[7].estado, 'limpo');
  assert.ok(porQuarto[7].chegadaHoje);
  // Cancelada não suja o quarto.
  assert.equal(porQuarto[8].estado, 'sem-registro');

  const resumo = resumirEstados(quartos);
  assert.equal(resumo.limpos, 2);
  assert.equal(resumo.sujos, 3);
  assert.equal(resumo.ocupados, 1);
  assert.equal(resumo.chegadasHoje, 2);
});

// --- API com Sheets e autenticação dublês ---

function criarSheetsFalso({ reservas = [], limpezas = [], abas = ['Base de Reservas', 'Governança'] } = {}) {
  const estado = {
    abas: [...abas],
    limpezas: limpezas.map(l => [...l]),
    appends: [],
    updates: [],
    batchUpdates: [],
  };
  const sheets = {
    spreadsheets: {
      get: async () => ({
        data: { sheets: estado.abas.map(title => ({ properties: { title } })) },
      }),
      batchUpdate: async (pedido) => {
        estado.batchUpdates.push(pedido);
        for (const req of pedido.resource.requests) {
          if (req.addSheet) estado.abas.push(req.addSheet.properties.title);
        }
        return { data: {} };
      },
      values: {
        get: async ({ range }) => {
          if (range.startsWith('Base de Reservas')) {
            return { data: { values: [['ID'], ...reservas] } };
          }
          if (range.startsWith(ABA_LIMPEZAS)) {
            return { data: { values: [['ID'], ...estado.limpezas] } };
          }
          throw new Error('range inesperado: ' + range);
        },
        append: async (pedido) => {
          estado.appends.push(pedido);
          estado.limpezas.push(...pedido.resource.values);
          return { data: {} };
        },
        update: async (pedido) => {
          estado.updates.push(pedido);
          return { data: {} };
        },
      },
    },
  };
  return { sheets, estado };
}

function criarResposta() {
  return {
    statusCode: null,
    corpo: null,
    headers: {},
    setHeader(nome, valor) { this.headers[nome] = valor; },
    status(codigo) { this.statusCode = codigo; return this; },
    json(corpo) { this.corpo = corpo; return this; },
    end() { return this; },
  };
}

const autenticarOk = async () => ({ email: 'limpeza@hotel.example', spreadsheetId: 'planilha-1' });
const agoraFixo = () => new Date('2026-12-30T15:00:00.000Z');

test('GET cria a aba própria na primeira utilização, sem tocar na aba manual antiga', async () => {
  const { sheets, estado } = criarSheetsFalso({
    reservas: [reserva({ quarto: 2, checkin: '27/12/2026', checkout: '30/12/2026' })],
  });
  const handler = criarHandler({ sheets, autenticarFn: autenticarOk, agora: agoraFixo });
  const res = criarResposta();
  await handler({ method: 'GET', headers: {} }, res);

  assert.equal(res.statusCode, 200);
  assert.ok(estado.abas.includes(ABA_LIMPEZAS), 'aba nova criada');
  assert.ok(estado.abas.includes('Governança'), 'aba manual antiga preservada');
  assert.equal(estado.updates[0].valueInputOption, 'RAW');
  assert.equal(res.corpo.data.quartos.find(q => q.quarto === 2).estado, 'sujo');
  assert.deepEqual(res.corpo.data.configuracoes, [...CONFIGURACOES]);
});

test('POST registra limpo com configuração, quem e quando, e devolve o estado atualizado', async () => {
  const { sheets, estado } = criarSheetsFalso({
    reservas: [reserva({ id: 'R9', quarto: 2, checkin: '27/12/2026', checkout: '30/12/2026' })],
    abas: ['Base de Reservas', ABA_LIMPEZAS],
  });
  const handler = criarHandler({ sheets, autenticarFn: autenticarOk, agora: agoraFixo });
  const res = criarResposta();
  await handler({
    method: 'POST', headers: {},
    body: { quarto: 2, configuracao: '1 casal e 2 solteiros' },
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(estado.appends.length, 1);
  assert.equal(estado.appends[0].valueInputOption, 'RAW');
  const linha = estado.appends[0].resource.values[0];
  assert.equal(linha[1], 2);
  assert.equal(linha[2], '1 casal e 2 solteiros');
  assert.equal(linha[3], 'limpeza@hotel.example');
  assert.equal(linha[4], '2026-12-30T15:00:00.000Z');
  assert.equal(linha[5], '30/12/2026', 'referência do check-out atendido');
  assert.equal(linha[6], 'R9');
  assert.equal(res.corpo.data.quarto.estado, 'limpo');
  assert.equal(res.corpo.data.quarto.limpeza.configuracao, '1 casal e 2 solteiros');
});

test('POST recusa configuração fora da lista (400) e quarto ocupado (409), sem gravar', async () => {
  const { sheets, estado } = criarSheetsFalso({
    reservas: [reserva({ quarto: 1, checkin: '28/12/2026', checkout: '02/01/2027' })],
    abas: ['Base de Reservas', ABA_LIMPEZAS],
  });
  const handler = criarHandler({ sheets, autenticarFn: autenticarOk, agora: agoraFixo });

  const resInvalida = criarResposta();
  await handler({ method: 'POST', headers: {}, body: { quarto: 2, configuracao: 'king' } }, resInvalida);
  assert.equal(resInvalida.statusCode, 400);
  assert.equal(resInvalida.corpo.campo, 'configuracao');

  const resOcupado = criarResposta();
  await handler({ method: 'POST', headers: {}, body: { quarto: 1, configuracao: '1 casal' } }, resOcupado);
  assert.equal(resOcupado.statusCode, 409);
  assert.equal(resOcupado.corpo.campo, 'quarto');

  assert.equal(estado.appends.length, 0, 'nada gravado nas recusas');
});

test('tela de Governança mostra estados, configuração, filtro e grava pela API', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes("apiFetch(API + '/api/governanca' + consulta)"), 'tela lê o estado e o movimento da API');
  assert.ok(html.includes("apiFetch(API + '/api/governanca', {"), 'tela grava pela API');
  for (const configuracao of CONFIGURACOES) {
    assert.ok(html.includes(`'${configuracao}'`), `opção na tela: ${configuracao}`);
  }
  assert.ok(html.includes("filtrarGovernanca('limpo')"), 'recepção filtra os limpos');
  assert.ok(html.includes('escHtml(q.limpeza.configuracao)'), 'configuração exibida com escape');
  assert.ok(html.includes('escHtml(q.limpeza.quem'), 'quem arrumou exibido com escape');
  assert.ok(!html.includes('limpezaState'), 'estado em memória antigo removido');
});
