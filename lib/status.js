// Status canônicos de reserva, compartilhados entre APIs e regras.
// A planilha guarda texto livre e já tem grafias legadas (ex.: "Líquidado"
// com acento, "cancelada" no feminino). A leitura normaliza essas grafias
// para o status canônico, sem precisar corrigir a planilha na mão; a
// escrita sempre grava a forma canônica.
const STATUS = Object.freeze({
  RESERVADO: 'Reservado',
  PRE_RESERVA: 'Pré-Reserva',
  CONFIRMADO: 'Confirmado',
  LIQUIDADO: 'Liquidado',
  CORTESIA: 'Cortesia',
  CHECK_IN: 'Check-in',
  CHECK_OUT: 'Check-out',
  NO_SHOW: 'No-show',
  CANCELADO: 'Cancelado',
  EXPIRADO: 'Expirado',
});

const STATUS_CANONICOS = Object.freeze(Object.values(STATUS));

// Status que NÃO ocupam quarto nem contam como reserva ativa.
const STATUS_INATIVOS = Object.freeze([
  STATUS.CANCELADO,
  STATUS.EXPIRADO,
  STATUS.NO_SHOW,
]);

function chaveStatus(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

const ALIASES = {
  reservado: STATUS.RESERVADO,
  reservada: STATUS.RESERVADO,
  'pre-reserva': STATUS.PRE_RESERVA,
  prereserva: STATUS.PRE_RESERVA,
  confirmado: STATUS.CONFIRMADO,
  confirmada: STATUS.CONFIRMADO,
  liquidado: STATUS.LIQUIDADO,
  liquidada: STATUS.LIQUIDADO,
  cortesia: STATUS.CORTESIA,
  'check-in': STATUS.CHECK_IN,
  checkin: STATUS.CHECK_IN,
  'check-out': STATUS.CHECK_OUT,
  checkout: STATUS.CHECK_OUT,
  'no-show': STATUS.NO_SHOW,
  noshow: STATUS.NO_SHOW,
  cancelado: STATUS.CANCELADO,
  cancelada: STATUS.CANCELADO,
  expirado: STATUS.EXPIRADO,
  expirada: STATUS.EXPIRADO,
};

// Converte qualquer grafia conhecida para o status canônico.
// Valor desconhecido volta como veio (só aparado), para não apagar
// informação que a recepção tenha escrito à mão na planilha.
function normalizarStatus(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return '';
  return ALIASES[chaveStatus(texto)] || texto;
}

function statusAtivo(valor) {
  return !STATUS_INATIVOS.includes(normalizarStatus(valor));
}

module.exports = {
  STATUS,
  STATUS_CANONICOS,
  STATUS_INATIVOS,
  normalizarStatus,
  statusAtivo,
};
