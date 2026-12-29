const crypto = require('crypto');
const { STATUS_CANONICOS, normalizarStatus, statusAtivo } = require('./status');

// Validação de servidor e regras anti-duplicação, separadas das APIs para
// poderem ser testadas sem Google Sheets. Antes, a trava anti-overbooking
// só existia no navegador: envio duplicado do formulário (clique duplo,
// retry) criava a reserva duas vezes e POST direto nem passava pela trava.

const QUARTOS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21]);

function texto(valor) {
  return String(valor == null ? '' : valor).trim();
}

function somenteDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

// Telefone comparável: só dígitos, sem o código do país quando presente.
function normalizarTelefone(valor) {
  let d = somenteDigitos(valor);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}

function limparTexto(valor) {
  return texto(valor)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// Aceita dd/mm/aaaa (formato gravado na planilha) e aaaa-mm-dd (front).
// Retorna Date UTC ou null se a data não existir no calendário.
function parseData(valor) {
  const s = texto(valor);
  let dia; let mes; let ano;
  let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) { [, dia, mes, ano] = m; } else {
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    [, ano, mes, dia] = m;
  }
  const d = new Date(Date.UTC(+ano, +mes - 1, +dia));
  if (d.getUTCFullYear() !== +ano || d.getUTCMonth() !== +mes - 1 || d.getUTCDate() !== +dia) return null;
  return d;
}

// Número em formato brasileiro ou JSON. Retorna null se não for número.
function parseNumero(valor) {
  if (valor === '' || valor == null) return null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  const limpo = texto(valor).replace(/^R\$\s*/i, '').replace(/\s+/g, '');
  const normalizado = limpo.includes(',')
    ? limpo.replace(/\./g, '').replace(',', '.')
    : limpo;
  if (!/^-?\d+(\.\d+)?$/.test(normalizado)) return null;
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : null;
}

function erro(campo, mensagem) {
  return { campo, mensagem };
}

// ID único e legível: prefixo + data/hora + aleatório curto.
// Substitui o ID por contagem de linhas, que duplicava quando uma linha
// era apagada ou dois envios chegavam juntos. IDs antigos não mudam.
function gerarId(prefixo, agora = new Date()) {
  const p = (n, l = 2) => String(n).padStart(l, '0');
  const carimbo = `${String(agora.getFullYear()).slice(2)}${p(agora.getMonth() + 1)}${p(agora.getDate())}${p(agora.getHours())}${p(agora.getMinutes())}${p(agora.getSeconds())}`;
  const aleatorio = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefixo}-${carimbo}-${aleatorio}`;
}

function validarStatusInformado(valor) {
  if (!texto(valor)) return null;
  const canonico = normalizarStatus(valor);
  return STATUS_CANONICOS.includes(canonico)
    ? null
    : erro('status', `Status inválido: "${texto(valor)}". Use um status conhecido do sistema.`);
}

function validarReserva(body) {
  const dados = body || {};
  const erros = [];

  if (texto(dados.hospede).length < 2) erros.push(erro('hospede', 'Informe o nome do hóspede.'));
  const telefone = normalizarTelefone(dados.telefone);
  if (!telefone) erros.push(erro('telefone', 'Informe o telefone/WhatsApp do hóspede.'));
  else if (telefone.length < 10 || telefone.length > 11) {
    erros.push(erro('telefone', 'Telefone inválido: informe DDD + número (10 ou 11 dígitos).'));
  }

  const quarto = parseNumero(dados.quarto);
  if (quarto == null || !QUARTOS.includes(quarto)) {
    erros.push(erro('quarto', 'Selecione um quarto válido do hotel.'));
  }

  const checkin = parseData(dados.checkin);
  const checkout = parseData(dados.checkout);
  if (!checkin) erros.push(erro('checkin', 'Data de check-in inválida.'));
  if (!checkout) erros.push(erro('checkout', 'Data de check-out inválida.'));
  if (checkin && checkout && checkout <= checkin) {
    erros.push(erro('checkout', 'O check-out deve ser posterior ao check-in.'));
  }

  for (const campo of ['valorDiaria', 'valorEntrada', 'valorTotal']) {
    if (texto(dados[campo]) !== '' || typeof dados[campo] === 'number') {
      const n = parseNumero(dados[campo]);
      if (n == null) erros.push(erro(campo, 'Valor inválido: informe um número.'));
      else if (n < 0) erros.push(erro(campo, 'Valor não pode ser negativo.'));
    }
  }

  const adultos = texto(dados.adultos) === '' ? null : parseNumero(dados.adultos);
  if (adultos != null && (!Number.isInteger(adultos) || adultos < 1)) {
    erros.push(erro('adultos', 'Adultos deve ser um número inteiro a partir de 1.'));
  }
  const criancas = texto(dados.criancas) === '' ? null : parseNumero(dados.criancas);
  if (criancas != null && (!Number.isInteger(criancas) || criancas < 0)) {
    erros.push(erro('criancas', 'Crianças deve ser um número inteiro a partir de 0.'));
  }

  const statusErro = validarStatusInformado(dados.status);
  if (statusErro) erros.push(statusErro);

  return erros;
}

// Conflito de quarto+período contra as linhas existentes da planilha
// (arrays A:R, sem cabeçalho). Cancelada/expirada/no-show não bloqueia.
// ignorarId exclui a própria reserva numa edição/reativação.
function encontrarConflito(linhas, { quarto, checkin, checkout, ignorarId } = {}) {
  const ci = parseData(checkin);
  const co = parseData(checkout);
  if (!ci || !co) return null;
  for (const r of linhas || []) {
    if (!r || !r[1]) continue;
    if (ignorarId != null && String(r[0]) === String(ignorarId)) continue;
    if (String(r[7]).trim() !== String(quarto).trim()) continue;
    if (!statusAtivo(r[13])) continue;
    const existenteCi = parseData(r[11]);
    const existenteCo = parseData(r[12]);
    if (!existenteCi || !existenteCo) continue;
    if (ci < existenteCo && existenteCi < co) {
      return { id: r[0], hospede: r[1], checkin: r[11], checkout: r[12], status: normalizarStatus(r[13]) };
    }
  }
  return null;
}

// Reserva já criada com a mesma chave de idempotência (coluna P).
function encontrarPorChaveIdempotencia(linhas, chave) {
  const k = texto(chave);
  if (!k) return null;
  const linha = (linhas || []).find(r => r && texto(r[15]) === k);
  return linha ? { id: linha[0], hospede: linha[1] } : null;
}

// Cadastro existente do hóspede: primeiro pelo telefone (mais confiável),
// depois pelo nome normalizado (sem acento/caixa/espaços extras).
function encontrarHospede(linhas, { nome, telefone } = {}) {
  const tel = normalizarTelefone(telefone);
  if (tel) {
    const idx = (linhas || []).findIndex(h => h && normalizarTelefone(h[2]) === tel);
    if (idx !== -1) return idx;
  }
  const nomeLimpo = limparTexto(nome);
  if (!nomeLimpo) return -1;
  return (linhas || []).findIndex(h => h && limparTexto(h[1]) === nomeLimpo);
}

function validarHospede(body) {
  const dados = body || {};
  const erros = [];
  if (texto(dados.nome).length < 2) erros.push(erro('nome', 'Informe o nome do hóspede.'));
  if (texto(dados.telefone)) {
    const tel = normalizarTelefone(dados.telefone);
    if (tel.length < 10 || tel.length > 11) {
      erros.push(erro('telefone', 'Telefone inválido: informe DDD + número (10 ou 11 dígitos).'));
    }
  }
  if (texto(dados.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(texto(dados.email))) {
    erros.push(erro('email', 'E-mail inválido.'));
  }
  return erros;
}

function validarCheckin(body) {
  const dados = body || {};
  const erros = [];
  if (!texto(dados.id)) erros.push(erro('id', 'Informe o ID da reserva.'));
  const cpf = somenteDigitos(dados.cpf);
  if (!cpf) erros.push(erro('cpf', 'Informe o CPF do hóspede.'));
  else if (cpf.length !== 11) erros.push(erro('cpf', 'CPF inválido: deve ter 11 dígitos.'));
  return erros;
}

function validarLogbook(body) {
  const dados = body || {};
  const erros = [];
  if (!texto(dados.ocorrencia)) erros.push(erro('ocorrencia', 'Informe a ocorrência.'));
  if (texto(dados.ocorrencia).length > 2000) {
    erros.push(erro('ocorrencia', 'Ocorrência muito longa (máximo de 2000 caracteres).'));
  }
  return erros;
}

function validarProduto(body) {
  const dados = body || {};
  const erros = [];
  if (!texto(dados.nome)) erros.push(erro('nome', 'Informe o nome do produto.'));
  const preco = parseNumero(dados.preco);
  if (texto(dados.preco) !== '' && (preco == null || preco < 0)) {
    erros.push(erro('preco', 'Preço inválido: informe um valor a partir de zero.'));
  }
  const estoque = texto(dados.estoqueComprado) === '' ? 0 : parseNumero(dados.estoqueComprado);
  if (estoque == null || !Number.isInteger(estoque) || estoque < 0) {
    erros.push(erro('estoqueComprado', 'Estoque comprado deve ser um número inteiro a partir de 0.'));
  }
  return erros;
}

function validarVenda(body) {
  const dados = body || {};
  const erros = [];
  if (!texto(dados.produto)) erros.push(erro('produto', 'Informe o produto.'));
  const quantidade = parseNumero(dados.quantidade);
  if (quantidade == null || !Number.isInteger(quantidade) || quantidade < 1) {
    erros.push(erro('quantidade', 'Quantidade deve ser um número inteiro a partir de 1.'));
  }
  return erros;
}

// Resposta 400 padronizada: mensagem do primeiro erro + lista completa.
function responderErros(res, erros) {
  return res.status(400).json({
    success: false,
    error: erros[0].mensagem,
    campo: erros[0].campo,
    erros,
  });
}

module.exports = {
  QUARTOS,
  texto,
  somenteDigitos,
  normalizarTelefone,
  limparTexto,
  parseData,
  parseNumero,
  gerarId,
  validarReserva,
  validarStatusInformado,
  encontrarConflito,
  encontrarPorChaveIdempotencia,
  encontrarHospede,
  validarHospede,
  validarCheckin,
  validarLogbook,
  validarProduto,
  validarVenda,
  responderErros,
};
