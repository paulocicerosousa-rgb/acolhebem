const { sheets } = require('./_sheets');
const { aplicarCors, autenticar } = require('./_auth');
const { gerarId, validarLogbook, responderErros } = require('../lib/validacao');

module.exports = async (req, res) => {
  aplicarCors(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const sessao = await autenticar(req, res);
    if (!sessao) return;
    const spreadsheetId = sessao.spreadsheetId;

    // ==========================================
    // 1. LISTAR OCORRÊNCIAS (GET)
    // ==========================================
    if (req.method === 'GET') {
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Logbook!A:D'
      });

      const rows = (response.data.values || []).slice(1);

      const ocorrencias = rows
        .filter(r => r && r[3]) // Filtra se tiver ocorrência
        .map((r, i) => ({
          id: r[0] || i + 1,
          dataHora: r[1] || '',
          recepconista: r[2] || '',
          ocorrencia: r[3] || ''
        }))
        .reverse(); // Mostra as mais recentes primeiro

      return res.status(200).json({
        success: true,
        data: ocorrencias
      });
    }

    // ==========================================
    // 2. REGISTRAR OCORRÊNCIA (POST)
    // ==========================================
    if (req.method === 'POST') {
      const body = req.body || {};

      const erros = validarLogbook(body);
      if (erros.length) return responderErros(res, erros);

      const nextId = gerarId('L');
      const agora = new Date().toLocaleString('pt-BR');

      const linha = [
        nextId,
        agora,
        body.recepcionista || 'Recepção',
        body.ocorrencia || ''
      ];

      await sheets.spreadsheets.values.append({
        spreadsheetId: spreadsheetId,
        range: 'Logbook!A:D',
        // RAW: dado do usuário nunca vira fórmula na planilha
        valueInputOption: 'RAW',
        resource: {
          values: [linha]
        }
      });

      return res.status(201).json({
        success: true,
        message: 'Ocorrência registrada com sucesso!',
        id: nextId
      });
    }

    return res.status(405).json({ error: 'Método não permitido' });

  } catch (error) {
    return res.status(500).json({
      error: 'Erro interno',
      details: error.message
    });
  }
};
