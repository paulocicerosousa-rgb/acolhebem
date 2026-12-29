import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { STATUS, normalizarStatus, statusAtivo } = require('../lib/status.js');
const {
  montarLinhaReserva,
  montarLinhaHospedeNovo,
  montarLinhaHospedeRecorrente,
} = require('../lib/reserva-dados.js');
const rules = require('../lib/operational-rules.js');

test('status legado com acento e variações vira canônico', () => {
  assert.equal(normalizarStatus('Líquidado'), 'Liquidado');
  assert.equal(normalizarStatus(' LIQUIDADA '), 'Liquidado');
  assert.equal(normalizarStatus('cancelada'), 'Cancelado');
  assert.equal(normalizarStatus('Expirada'), 'Expirado');
  assert.equal(normalizarStatus('pre reserva'), 'Pré-Reserva');
  assert.equal(normalizarStatus('checkin'), 'Check-in');
  assert.equal(normalizarStatus('Reservado'), 'Reservado');
  assert.equal(normalizarStatus(''), '');
  // Desconhecido é preservado, não apagado
  assert.equal(normalizarStatus('Aguardando depósito'), 'Aguardando depósito');
});

test('cancelada, expirada e no-show não ocupam quarto', () => {
  assert.equal(statusAtivo('Cancelado'), false);
  assert.equal(statusAtivo('cancelada'), false);
  assert.equal(statusAtivo('Expirado'), false);
  assert.equal(statusAtivo('No-show'), false);
  assert.equal(statusAtivo('Reservado'), true);
  assert.equal(statusAtivo('Líquidado'), true);
  assert.equal(statusAtivo('Cortesia'), true);
  // A lib de regras enxerga o mesmo padrão
  assert.equal(rules.canTransition('reservada', 'cancelada'), true);
  assert.equal(
    rules.calcMetrics(
      [{ status: 'Reservado' }, { status: 'cancelada' }, { status: 'Líquidado' }],
      2,
      300
    ).activeReservations,
    2
  );
});

test('reserva grava telefone e cidade nas colunas próprias (Q/R)', () => {
  const linha = montarLinhaReserva(
    {
      hospede: ' Maria Silva ',
      telefone: ' 85989888878 ',
      cidade: ' Fortaleza ',
      observacoes: 'Chega tarde',
      status: 'líquidado',
      quarto: 5,
      checkin: '10/01/2027',
      checkout: '12/01/2027',
    },
    66,
    '29/12/2026'
  );
  assert.equal(linha.length, 18);
  assert.equal(linha[1], 'Maria Silva');
  assert.equal(linha[10], 'Chega tarde'); // observações sem telefone embutido
  assert.equal(linha[13], STATUS.LIQUIDADO); // status já canônico na escrita
  assert.equal(linha[16], '85989888878');
  assert.equal(linha[17], 'Fortaleza');
});

test('hóspede novo e recorrente persistem telefone e cidade', () => {
  const novo = montarLinhaHospedeNovo(
    { hospede: 'Maria Silva', telefone: '85989888878', cidade: 'Fortaleza' },
    49,
    '29/12/2026'
  );
  assert.deepEqual(novo.slice(0, 4), [49, 'Maria Silva', '85989888878', 'Fortaleza']);

  const atual = [7, 'Maria Silva', '', '', '', '01/08/2026', 2, '01/08/2026', '', ''];
  const recorrente = montarLinhaHospedeRecorrente(
    { telefone: '85989888878', cidade: 'Fortaleza' },
    atual,
    '29/12/2026'
  );
  assert.equal(recorrente[2], '85989888878');
  assert.equal(recorrente[3], 'Fortaleza');
  assert.equal(recorrente[6], 3);

  // Reserva sem telefone/cidade não apaga o cadastro existente
  const semApagar = montarLinhaHospedeRecorrente(
    { telefone: '', cidade: '' },
    [7, 'Maria Silva', '85911112222', 'Sobral', '', '01/08/2026', 2, '01/08/2026', '', ''],
    '29/12/2026'
  );
  assert.equal(semApagar[2], '85911112222');
  assert.equal(semApagar[3], 'Sobral');
});

test('escHtml do front neutraliza HTML vindo da planilha', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const trecho = html.match(/function escHtml\(texto\) \{[\s\S]*?\n\}/);
  assert.ok(trecho, 'escHtml global existe no front');
  const escHtml = new Function(`${trecho[0]}; return escHtml;`)();
  assert.equal(
    escHtml('<img src=x onerror="alert(1)">'),
    '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'
  );
  assert.equal(escHtml("Maria d'Ávila & Filhos"), 'Maria d&#39;Ávila &amp; Filhos');
  assert.equal(escHtml(null), '');
  assert.equal(escHtml(0), '0');
});

test('front envia telefone e cidade na nova reserva', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /const cidade = document\.getElementById\('cidade'\)\.value\.trim\(\);/);
  assert.match(html, /observacoes: observacoesFinal,\s*\n\s*telefone,\s*\n\s*cidade,/);
  assert.doesNotMatch(html, /\[Whats: \$\{telefone\}\]/);
});

test('nenhuma API escreve com USER_ENTERED (injeção de fórmula)', () => {
  const arquivos = fs
    .readdirSync(new URL('../api', import.meta.url))
    .filter((nome) => nome.endsWith('.js'));
  for (const nome of arquivos) {
    const conteudo = fs.readFileSync(new URL(`../api/${nome}`, import.meta.url), 'utf8');
    assert.doesNotMatch(conteudo, /USER_ENTERED/, `${nome} ainda usa USER_ENTERED`);
  }
});
