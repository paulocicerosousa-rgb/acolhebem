const { QUARTOS, parseData, parseNumero, texto } = require('./validacao');
const { normalizarStatus, statusAtivo } = require('./status');

// Governança: comunicação entre limpeza e recepção.
//
// O quarto fica SUJO automaticamente quando uma reserva ativa termina
// (check-out hoje ou antes) e não há limpeza registrada depois desse
// check-out. Ao arrumar, a pessoa da limpeza registra o quarto como
// limpo informando a configuração da arrumação (lista fechada aprovada
// por Paulo em 30/12/2026). O registro guarda quem marcou e quando, e
// vale para qualquer pessoa logada — recepção vê na hora quais quartos
// estão limpos, sujos ou ocupados e em que arrumação o limpo está.

const CONFIGURACOES = Object.freeze([
  '1 solteiro',
  '2 solteiros',
  '3 solteiros',
  '4 solteiros',
  '5 solteiros',
  '6 solteiros',
  '1 casal',
  '2 casais',
  '1 casal e 1 solteiro',
  '1 casal e 2 solteiros',
  '1 casal e 3 solteiros',
]);

// Aba própria do aplicativo. A aba manual antiga "Governança" (modelo
// do sistema anterior, presente nas 3 planilhas) NÃO é tocada.
const ABA_LIMPEZAS = 'Governanca_Limpezas';
const CABECALHO_LIMPEZAS = Object.freeze([
  'ID', 'Quarto', 'Configuração', 'Quem', 'Quando', 'Check-out de referência', 'Reserva de referência',
]);

function erro(campo, mensagem) {
  return { campo, mensagem };
}

// Normaliza a configuração informada para a forma canônica da lista
// (aceita variação de caixa/espaços), ou null se fora da lista.
function normalizarConfiguracao(valor) {
  const chave = texto(valor).toLowerCase().replace(/\s+/g, ' ');
  return CONFIGURACOES.find(c => c.toLowerCase() === chave) || null;
}

function validarLimpeza(body) {
  const dados = body || {};
  const erros = [];
  const quarto = parseNumero(dados.quarto);
  if (quarto == null || !QUARTOS.includes(quarto)) {
    erros.push(erro('quarto', 'Selecione um quarto válido do hotel.'));
  }
  if (!texto(dados.configuracao)) {
    erros.push(erro('configuracao', 'Informe a configuração da arrumação do quarto.'));
  } else if (!normalizarConfiguracao(dados.configuracao)) {
    erros.push(erro('configuracao', 'Configuração inválida: escolha uma das arrumações da lista.'));
  }
  return erros;
}

// Data de hoje no fuso do hotel (servidor da Vercel roda em UTC; à
// noite no Brasil o UTC já virou o dia seguinte).
function hojeNoHotel(agora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Fortaleza',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(agora);
  const p = Object.fromEntries(partes.map(x => [x.type, x.value]));
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day));
}

function formatarDataBR(data) {
  if (!data) return '';
  const p = n => String(n).padStart(2, '0');
  return `${p(data.getUTCDate())}/${p(data.getUTCMonth() + 1)}/${data.getUTCFullYear()}`;
}

// Reservas no formato das linhas da planilha (A:R, sem cabeçalho) ou
// objetos já mapeados. Normaliza para o que a derivação precisa.
function normalizarReserva(r) {
  if (Array.isArray(r)) {
    return {
      id: r[0] || '', hospede: r[1] || '', quarto: r[7] || '',
      adultos: r[8] || '', criancas: r[9] || '',
      checkin: r[11] || '', checkout: r[12] || '', status: r[13] || '',
    };
  }
  return r || {};
}

// Limpezas no formato das linhas da aba Governanca_Limpezas (A:G, sem
// cabeçalho) ou objetos já mapeados.
function normalizarLimpeza(l) {
  if (Array.isArray(l)) {
    return {
      id: l[0] || '', quarto: l[1] || '', configuracao: l[2] || '',
      quem: l[3] || '', quando: l[4] || '',
      checkoutReferencia: l[5] || '', reservaReferencia: l[6] || '',
    };
  }
  return l || {};
}

// Última limpeza registrada de cada quarto (a de "quando" mais recente;
// em empate, a última da lista, que é a gravação mais nova).
function ultimasLimpezasPorQuarto(limpezas) {
  const mapa = new Map();
  for (const bruta of limpezas || []) {
    const limpeza = normalizarLimpeza(bruta);
    const quarto = parseNumero(limpeza.quarto);
    if (quarto == null || !QUARTOS.includes(quarto)) continue;
    const quando = Date.parse(limpeza.quando) || 0;
    const atual = mapa.get(quarto);
    if (!atual || quando >= atual.quandoMs) {
      mapa.set(quarto, { ...limpeza, quarto, quandoMs: quando });
    }
  }
  return mapa;
}

// Uma limpeza só "cobre" o último check-out se foi registrada para ele:
// a referência gravada (data do check-out que ela atendeu) precisa ser
// aquela ou posterior. Limpeza antiga, de antes do check-out, não
// conta — o quarto volta a ficar sujo quando a reserva acaba. Registros
// sem referência (arrumação inicial) valem pela data em que foram feitos.
function limpezaCobreCheckout(limpeza, ultimoCheckout) {
  if (!limpeza) return false;
  if (!ultimoCheckout) return true;
  const referencia = parseData(limpeza.checkoutReferencia);
  if (referencia) return referencia >= ultimoCheckout;
  const quando = limpeza.quandoMs ? new Date(limpeza.quandoMs) : null;
  if (!quando) return false;
  const diaLimpeza = Date.UTC(quando.getUTCFullYear(), quando.getUTCMonth(), quando.getUTCDate());
  return diaLimpeza >= ultimoCheckout.getTime();
}

// Deriva o estado de todos os quartos a partir das reservas e dos
// registros de limpeza. Estados:
//   ocupado      — reserva ativa cobrindo hoje (check-in antes de hoje
//                  e check-out depois de hoje);
//   sujo         — reserva ativa terminou (check-out hoje ou antes) e
//                  não há limpeza registrada depois desse check-out;
//   limpo        — limpeza registrada cobrindo o último check-out (ou
//                  arrumação inicial), com a configuração informada;
//   sem-registro — sem reserva encerrada e sem limpeza registrada:
//                  não inventamos sujeira nem limpeza.
function derivarEstadosQuartos(reservasBrutas, limpezasBrutas, hoje = hojeNoHotel()) {
  const reservas = (reservasBrutas || [])
    .map(normalizarReserva)
    .filter(r => r.hospede && statusAtivo(r.status))
    .map(r => ({
      ...r,
      quartoNumero: parseNumero(r.quarto),
      checkinData: parseData(r.checkin),
      checkoutData: parseData(r.checkout),
      status: normalizarStatus(r.status),
    }))
    .filter(r => r.quartoNumero != null && QUARTOS.includes(r.quartoNumero) && r.checkinData && r.checkoutData);
  const limpezas = ultimasLimpezasPorQuarto(limpezasBrutas);

  return QUARTOS.map(quarto => {
    const doQuarto = reservas.filter(r => r.quartoNumero === quarto);
    const ocupante = doQuarto.find(r => r.checkinData < hoje && hoje < r.checkoutData) || null;
    const chegadaHoje = doQuarto.find(r => r.checkinData.getTime() === hoje.getTime()) || null;
    const encerradas = doQuarto
      .filter(r => r.checkoutData <= hoje)
      .sort((a, b) => b.checkoutData - a.checkoutData);
    const ultimaEncerrada = encerradas[0] || null;
    const proximaChegada = doQuarto
      .filter(r => r.checkinData >= hoje)
      .sort((a, b) => a.checkinData - b.checkinData)[0] || null;
    const limpeza = limpezas.get(quarto) || null;

    const base = {
      quarto,
      chegadaHoje: chegadaHoje
        ? { hospede: chegadaHoje.hospede, checkout: formatarDataBR(chegadaHoje.checkoutData) }
        : null,
      proximaChegada: proximaChegada
        ? { hospede: proximaChegada.hospede, checkin: formatarDataBR(proximaChegada.checkinData) }
        : null,
      ultimoCheckout: ultimaEncerrada
        ? {
            hospede: ultimaEncerrada.hospede,
            data: formatarDataBR(ultimaEncerrada.checkoutData),
            reservaId: ultimaEncerrada.id || '',
          }
        : null,
      limpeza: limpeza
        ? {
            configuracao: normalizarConfiguracao(limpeza.configuracao) || texto(limpeza.configuracao),
            quem: limpeza.quem || '',
            quando: limpeza.quando || '',
          }
        : null,
    };

    if (ocupante) {
      return {
        ...base,
        estado: 'ocupado',
        hospedeAtual: ocupante.hospede,
        checkoutAtual: formatarDataBR(ocupante.checkoutData),
      };
    }
    if (ultimaEncerrada && !limpezaCobreCheckout(limpeza, ultimaEncerrada.checkoutData)) {
      return { ...base, estado: 'sujo' };
    }
    if (limpeza) {
      return { ...base, estado: 'limpo' };
    }
    return { ...base, estado: 'sem-registro' };
  });
}

// Movimento do dia para a pessoa da limpeza ao chegar de manhã:
// check-outs da data (recolher enxoval; esses quartos ficarão sujos) e
// check-ins da data (preparar quartos), cada chegada com o estado atual
// de limpeza do quarto para priorizar quem chega e ainda não está
// limpo. A data é escolhível (hoje, amanhã, qualquer dia); os estados
// de limpeza são os de agora, derivados como no restante da tela.
function derivarMovimentoDia(reservasBrutas, limpezasBrutas, data, hoje = hojeNoHotel()) {
  const reservas = (reservasBrutas || [])
    .map(normalizarReserva)
    .filter(r => r.hospede && statusAtivo(r.status))
    .map(r => ({
      ...r,
      quartoNumero: parseNumero(r.quarto),
      adultosNumero: parseNumero(r.adultos),
      criancasNumero: parseNumero(r.criancas),
      checkinData: parseData(r.checkin),
      checkoutData: parseData(r.checkout),
      status: normalizarStatus(r.status),
    }))
    .filter(r => r.quartoNumero != null && QUARTOS.includes(r.quartoNumero) && r.checkinData && r.checkoutData)
    .sort((a, b) => a.quartoNumero - b.quartoNumero);

  const estados = new Map(
    derivarEstadosQuartos(reservasBrutas, limpezasBrutas, hoje).map(q => [q.quarto, q]),
  );
  const mesmoDia = d => d && d.getTime() === data.getTime();
  const pessoas = r => ({
    adultos: r.adultosNumero == null ? '' : r.adultosNumero,
    criancas: r.criancasNumero == null ? '' : r.criancasNumero,
  });

  const checkouts = reservas
    .filter(r => mesmoDia(r.checkoutData))
    .map(r => ({
      quarto: r.quartoNumero,
      hospede: r.hospede,
      ...pessoas(r),
      checkin: formatarDataBR(r.checkinData),
      checkout: formatarDataBR(r.checkoutData),
      status: r.status,
      ficaraSujo: true,
    }));

  const checkins = reservas
    .filter(r => mesmoDia(r.checkinData))
    .map(r => {
      const estadoQuarto = estados.get(r.quartoNumero) || {};
      return {
        quarto: r.quartoNumero,
        hospede: r.hospede,
        ...pessoas(r),
        checkin: formatarDataBR(r.checkinData),
        checkout: formatarDataBR(r.checkoutData),
        status: r.status,
        estadoLimpeza: estadoQuarto.estado || 'sem-registro',
        configuracao: estadoQuarto.limpeza ? estadoQuarto.limpeza.configuracao : '',
        precisaLimpeza: estadoQuarto.estado !== 'limpo',
      };
    });

  return {
    data: data.toISOString().slice(0, 10),
    dataBR: formatarDataBR(data),
    checkins,
    checkouts,
    resumo: {
      totalCheckins: checkins.length,
      totalCheckouts: checkouts.length,
      chegadasPrecisandoLimpeza: checkins.filter(c => c.precisaLimpeza).length,
    },
  };
}

function resumirEstados(quartos) {
  const resumo = { limpos: 0, sujos: 0, ocupados: 0, semRegistro: 0, chegadasHoje: 0 };
  for (const q of quartos || []) {
    if (q.estado === 'limpo') resumo.limpos += 1;
    else if (q.estado === 'sujo') resumo.sujos += 1;
    else if (q.estado === 'ocupado') resumo.ocupados += 1;
    else resumo.semRegistro += 1;
    if (q.chegadaHoje) resumo.chegadasHoje += 1;
  }
  return resumo;
}

module.exports = {
  CONFIGURACOES,
  ABA_LIMPEZAS,
  CABECALHO_LIMPEZAS,
  normalizarConfiguracao,
  validarLimpeza,
  hojeNoHotel,
  formatarDataBR,
  ultimasLimpezasPorQuarto,
  limpezaCobreCheckout,
  derivarEstadosQuartos,
  derivarMovimentoDia,
  resumirEstados,
};
