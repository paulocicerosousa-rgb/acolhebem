const { STATUS_CANONICOS, normalizarStatus, statusAtivo } = require('./status');
const STATES = STATUS_CANONICOS;
const TRANSITIONS = {
  Reservado: ['Confirmado','Cancelado'], Confirmado: ['Check-in','Cancelado'],
  'Check-in': ['Check-out'], 'Check-out': [], 'No-show': [], Cancelado: []
};
function canTransition(from, to) {
  const origem = normalizarStatus(from);
  const destino = normalizarStatus(to);
  return STATES.includes(origem) && (TRANSITIONS[origem] || []).includes(destino);
}
function isRoomSellable(blocked) { return blocked !== true; }
function calcMetrics(reservations, roomNights, revenue) {
  const active = reservations.filter(r => statusAtivo(r.status));
  const adr = roomNights ? revenue / roomNights : 0;
  return { activeReservations: active.length, roomNights, revenue, adr, revpar: roomNights ? revenue / roomNights : 0 };
}
module.exports = { STATES, canTransition, isRoomSellable, calcMetrics };
