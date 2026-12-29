import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  gerarId,
  parseData,
  validarReserva,
  encontrarConflito,
  encontrarPorChaveIdempotencia,
  encontrarHospede,
  validarHospede,
  validarCheckin,
  validarProduto,
  validarVenda,
} = require('../lib/validacao.js');
const { montarLinhaReserva } = require('../lib/reserva-dados.js');

const reservaValida = {
  hospede: 'Maria Silva',
  telefone: '85989888878',
  quarto: '5',
  checkin: '10/01/2027',
  checkout: '12/01/2027',
  adultos: '2',
  criancas: '0',
  status: 'Reservado',
  valorDiaria: 200,
  valorEntrada: '100,00',
  valorTotal: 400,
};

test('reserva válida passa na validação do servidor', () => {
  assert.deepEqual(validarReserva(reservaValida), []);
  // Datas em ISO (front) também são aceitas
  assert.deepEqual(
    validarReserva({ ...reservaValida, checkin: '2027-01-10', checkout: '2027-01-12' }),
    []
  );
});

test('validação recusa obrigatórios, quarto inexistente e telefone curto', () => {
  const campos = validarReserva({}).map(e => e.campo);
  assert.ok(campos.includes('hospede'));
  assert.ok(campos.includes('telefone'));
  assert.ok(campos.includes('quarto'));
  assert.ok(campos.includes('checkin'));
  assert.ok(campos.includes('checkout'));

  // Quarto 13 não existe no hotel; 99 também não
  assert.ok(validarReserva({ ...reservaValida, quarto: 13 }).some(e => e.campo === 'quarto'));
  assert.ok(validarReserva({ ...reservaValida, quarto: 99 }).some(e => e.campo === 'quarto'));
  assert.ok(validarReserva({ ...reservaValida, telefone: '123' }).some(e => e.campo === 'telefone'));
});

test('validação recusa data inexistente e checkout antes do checkin', () => {
  assert.equal(parseData('31/02/2027'), null);
  assert.equal(parseData('2027-02-31'), null);
  assert.ok(parseData('29/02/2028')); // ano bissexto existe
  assert.ok(
    validarReserva({ ...reservaValida, checkout: '09/01/2027' }).some(e => e.campo === 'checkout')
  );
  assert.ok(
    validarReserva({ ...reservaValida, checkout: '10/01/2027' }).some(e => e.campo === 'checkout')
  );
});

test('validação recusa valor negativo, adultos zero e status desconhecido', () => {
  assert.ok(validarReserva({ ...reservaValida, valorDiaria: -1 }).some(e => e.campo === 'valorDiaria'));
  assert.ok(validarReserva({ ...reservaValida, valorTotal: 'abc' }).some(e => e.campo === 'valorTotal'));
  assert.ok(validarReserva({ ...reservaValida, adultos: 0 }).some(e => e.campo === 'adultos'));
  assert.ok(validarReserva({ ...reservaValida, criancas: -1 }).some(e => e.campo === 'criancas'));
  assert.ok(validarReserva({ ...reservaValida, status: 'Aguardando depósito' }).some(e => e.campo === 'status'));
  // Grafia legada conhecida continua aceita (vira canônica ao gravar)
  assert.deepEqual(validarReserva({ ...reservaValida, status: 'líquidado' }), []);
});

// Linha A:R como vem da planilha
function linhaReserva({ id = 1, hospede = 'Maria Silva', quarto = '5', checkin = '10/01/2027', checkout = '12/01/2027', status = 'Reservado', chave = '' } = {}) {
  const r = new Array(18).fill('');
  r[0] = id; r[1] = hospede; r[7] = quarto; r[11] = checkin; r[12] = checkout; r[13] = status; r[15] = chave;
  return r;
}

test('conflito de quarto+período é detectado; encostar na data não conflita', () => {
  const linhas = [linhaReserva({})];
  assert.ok(encontrarConflito(linhas, { quarto: 5, checkin: '11/01/2027', checkout: '13/01/2027' }));
  assert.ok(encontrarConflito(linhas, { quarto: '5', checkin: '09/01/2027', checkout: '11/01/2027' }));
  // Check-in no dia do check-out anterior: livre
  assert.equal(encontrarConflito(linhas, { quarto: 5, checkin: '12/01/2027', checkout: '14/01/2027' }), null);
  // Outro quarto: livre
  assert.equal(encontrarConflito(linhas, { quarto: 6, checkin: '10/01/2027', checkout: '12/01/2027' }), null);
  // A própria reserva é ignorada numa edição/reativação
  assert.equal(
    encontrarConflito(linhas, { quarto: 5, checkin: '10/01/2027', checkout: '12/01/2027', ignorarId: 1 }),
    null
  );
});

test('cancelada, expirada e no-show não bloqueiam o quarto', () => {
  for (const status of ['Cancelado', 'cancelada', 'Expirado', 'No-show']) {
    const linhas = [linhaReserva({ status })];
    assert.equal(
      encontrarConflito(linhas, { quarto: 5, checkin: '10/01/2027', checkout: '12/01/2027' }),
      null,
      status
    );
  }
});

test('idempotência: mesma chave encontra a reserva já criada', () => {
  const linhas = [linhaReserva({ id: 'R-1', chave: 'envio-abc' }), linhaReserva({ id: 2, quarto: '6' })];
  assert.equal(encontrarPorChaveIdempotencia(linhas, 'envio-abc').id, 'R-1');
  assert.equal(encontrarPorChaveIdempotencia(linhas, 'outra-chave'), null);
  assert.equal(encontrarPorChaveIdempotencia(linhas, ''), null);
  // A chave é gravada na coluna P (índice 15)
  const linha = montarLinhaReserva({ ...reservaValida, chaveIdempotencia: 'envio-abc' }, 'R-9', '29/12/2026');
  assert.equal(linha[15], 'envio-abc');
});

test('IDs únicos em criações seguidas, com prefixo legível', () => {
  const ids = new Set(Array.from({ length: 500 }, () => gerarId('R')));
  assert.equal(ids.size, 500);
  assert.match(gerarId('H'), /^H-\d{12}-[0-9A-F]{6}$/);
});

test('hóspede existente é reaproveitado por telefone ou nome normalizado', () => {
  const hospedes = [
    ['H-1', 'Maria Silva', '(85) 98988-8878', 'Fortaleza'],
    ['H-2', 'João Souza', '85977776666', 'Sobral'],
  ];
  // Telefone com código do país e formatação diferente
  assert.equal(encontrarHospede(hospedes, { nome: 'Outra Pessoa', telefone: '+55 85 98988-8878' }), 0);
  // Nome com acento/caixa/espaço diferente, sem telefone
  assert.equal(encontrarHospede(hospedes, { nome: '  JOAO   souza ', telefone: '' }), 1);
  assert.equal(encontrarHospede(hospedes, { nome: 'Pessoa Nova', telefone: '85911112222' }), -1);
});

test('validações de hóspede, check-in, produto e venda', () => {
  assert.ok(validarHospede({}).some(e => e.campo === 'nome'));
  assert.ok(validarHospede({ nome: 'Maria', email: 'sem-arroba' }).some(e => e.campo === 'email'));
  assert.deepEqual(validarHospede({ nome: 'Maria', telefone: '85989888878', email: 'm@exemplo.com' }), []);

  assert.ok(validarCheckin({ id: 1, cpf: '123' }).some(e => e.campo === 'cpf'));
  assert.deepEqual(validarCheckin({ id: 1, cpf: '123.456.789-01' }), []);

  assert.ok(validarProduto({ nome: 'Água', preco: -5 }).some(e => e.campo === 'preco'));
  assert.ok(validarProduto({ nome: 'Água', estoqueComprado: 1.5 }).some(e => e.campo === 'estoqueComprado'));
  assert.deepEqual(validarProduto({ nome: 'Água', preco: '5,00', estoqueComprado: 10 }), []);

  assert.ok(validarVenda({ produto: 'Água', quantidade: 0 }).some(e => e.campo === 'quantidade'));
  assert.deepEqual(validarVenda({ produto: 'Água', quantidade: 2 }), []);
});

test('APIs de escrita validam no servidor e não geram ID por contagem', () => {
  const reservas = fs.readFileSync(new URL('../api/reservas.js', import.meta.url), 'utf8');
  assert.match(reservas, /validarReserva\(body\)/);
  assert.match(reservas, /encontrarConflito/);
  assert.match(reservas, /status\(409\)/);
  assert.match(reservas, /encontrarPorChaveIdempotencia/);
  assert.doesNotMatch(reservas, /values \|\| \[\]\)\.length/);

  for (const arquivo of ['hospedes', 'logbook', 'checkin', 'snacks']) {
    const codigo = fs.readFileSync(new URL(`../api/${arquivo}.js`, import.meta.url), 'utf8');
    assert.match(codigo, /validar(Hospede|Logbook|Checkin|Produto|Venda)/, arquivo);
    assert.doesNotMatch(codigo, /nextId = .*\.length/, arquivo);
  }
});

test('front gera chave de idempotência, trava o botão e reusa em retry', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /chaveIdempotencia: chaveEnvioReserva/);
  assert.match(html, /if \(salvandoReserva\) return/);
  assert.match(html, /btnConfirmarReserva/);
  assert.match(html, /btnSalvar\.disabled = true/);
});
