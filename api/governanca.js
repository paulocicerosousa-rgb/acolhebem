const { aplicarCors, autenticar } = require('./_auth');
const { gerarId, parseData, parseNumero, responderErros, texto } = require('../lib/validacao');
const {
  CONFIGURACOES,
  ABA_LIMPEZAS,
  CABECALHO_LIMPEZAS,
  normalizarConfiguracao,
  validarLimpeza,
  hojeNoHotel,
  derivarEstadosQuartos,
  derivarMovimentoDia,
  resumirEstados,
} = require('../lib/governanca');

// Governança: estado de limpeza dos quartos para a pessoa da limpeza e
// para a recepção. O estado é derivado das reservas (sujo automático
// no check-out) + registros de limpeza persistidos na aba própria
// Governanca_Limpezas. A aba manual antiga "Governança" não é tocada.
//
// A aba Governanca_Limpezas é criada de forma segura na primeira
// utilização (com cabeçalho), então funciona também nas planilhas de
// teste que ainda não têm abas dos módulos novos. Criar a aba na
// planilha real só acontece quando a tela for aberta após o merge.

// Garante a aba de limpezas (cria com cabeçalho se não existir) sem
// mexer em nenhuma outra aba ou dado.
async function garantirAbaLimpezas(sheets, spreadsheetId) {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'sheets.properties.title',
  });
  const titulos = ((meta.data && meta.data.sheets) || [])
    .map(s => s.properties && s.properties.title);
  if (titulos.includes(ABA_LIMPEZAS)) return false;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    resource: {
      requests: [{ addSheet: { properties: { title: ABA_LIMPEZAS } } }],
    },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${ABA_LIMPEZAS}!A1:G1`,
    valueInputOption: 'RAW',
    resource: { values: [[...CABECALHO_LIMPEZAS]] },
  });
  return true;
}

async function lerReservas(sheets, spreadsheetId) {
  const resp = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: 'Base de Reservas!A:R',
  });
  return (resp.data.values || []).slice(1);
}

async function lerLimpezas(sheets, spreadsheetId) {
  await garantirAbaLimpezas(sheets, spreadsheetId);
  const resp = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${ABA_LIMPEZAS}!A:G`,
  });
  return (resp.data.values || []).slice(1);
}

function criarHandler({ sheets, autenticarFn, agora } = {}) {
  const relogio = agora || (() => new Date());
  return async (req, res) => {
    aplicarCors(req, res, 'GET, POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }

    try {
      const sessao = await autenticarFn(req, res);
      if (!sessao) return;
      const spreadsheetId = sessao.spreadsheetId;
      const hoje = hojeNoHotel(relogio());

      // ==========================================
      // 1. ESTADO DOS QUARTOS (GET)
      // ==========================================
      if (req.method === 'GET') {
        // Movimento do dia: ?data=aaaa-mm-dd (ou dd/mm/aaaa); sem o
        // parâmetro, hoje no fuso do hotel. Data inválida é 400
        // indicando o campo, sem ler a planilha.
        const dataInformada = texto(req.query && req.query.data);
        const dataMovimento = dataInformada ? parseData(dataInformada) : hoje;
        if (!dataMovimento) {
          return responderErros(res, [{
            campo: 'data',
            mensagem: 'Informe uma data válida para o movimento do dia.',
          }]);
        }
        const [reservas, limpezas] = await Promise.all([
          lerReservas(sheets, spreadsheetId),
          lerLimpezas(sheets, spreadsheetId),
        ]);
        const quartos = derivarEstadosQuartos(reservas, limpezas, hoje);
        return res.status(200).json({
          success: true,
          data: {
            quartos,
            resumo: resumirEstados(quartos),
            configuracoes: CONFIGURACOES,
            movimento: derivarMovimentoDia(reservas, limpezas, dataMovimento, hoje),
          },
        });
      }

      // ==========================================
      // 2. REGISTRAR QUARTO ARRUMADO (POST)
      // ==========================================
      if (req.method === 'POST') {
        const body = req.body || {};

        const erros = validarLimpeza(body);
        if (erros.length) return responderErros(res, erros);

        const quarto = parseNumero(body.quarto);
        const configuracao = normalizarConfiguracao(body.configuracao);

        const reservas = await lerReservas(sheets, spreadsheetId);
        const limpezas = await lerLimpezas(sheets, spreadsheetId);
        const estadoAtual = derivarEstadosQuartos(reservas, limpezas, hoje)
          .find(q => q.quarto === quarto);

        // Quarto com hóspede dentro não é arrumado para o próximo:
        // a limpeza vale quando a reserva acaba (check-out).
        if (estadoAtual && estadoAtual.estado === 'ocupado') {
          return res.status(409).json({
            success: false,
            error: `O quarto ${quarto} está ocupado até ${estadoAtual.checkoutAtual}. Marque a limpeza depois do check-out.`,
            campo: 'quarto',
          });
        }

        const quando = relogio().toISOString();
        const linha = [
          gerarId('G', relogio()),
          quarto,
          configuracao,
          sessao.email,
          quando,
          estadoAtual && estadoAtual.ultimoCheckout ? estadoAtual.ultimoCheckout.data : '',
          estadoAtual && estadoAtual.ultimoCheckout ? estadoAtual.ultimoCheckout.reservaId : '',
        ];

        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: `${ABA_LIMPEZAS}!A:G`,
          // RAW: dado do usuário nunca vira fórmula na planilha
          valueInputOption: 'RAW',
          resource: { values: [linha] },
        });

        const quartos = derivarEstadosQuartos(reservas, [...limpezas, linha], hoje);
        return res.status(201).json({
          success: true,
          message: `Quarto ${quarto} marcado como limpo (${configuracao}).`,
          data: {
            quarto: quartos.find(q => q.quarto === quarto),
            quartos,
            resumo: resumirEstados(quartos),
            configuracoes: CONFIGURACOES,
          },
        });
      }

      return res.status(405).json({ error: 'Método não permitido' });
    } catch (error) {
      return res.status(500).json({
        error: 'Erro interno',
        details: error.message,
      });
    }
  };
}

// Handler de produção: Sheets e autenticação reais, carregados sob
// demanda para os testes importarem a fábrica sem rede nem env.
let handlerPadrao = null;
module.exports = async (req, res) => {
  if (!handlerPadrao) {
    const { sheets } = require('./_sheets');
    handlerPadrao = criarHandler({ sheets, autenticarFn: autenticar });
  }
  return handlerPadrao(req, res);
};
module.exports.criarHandler = criarHandler;
module.exports.garantirAbaLimpezas = garantirAbaLimpezas;
