const { sheets } = require('./_sheets');
const { aplicarCors, autenticar } = require('./_auth');
const { STATUS, normalizarStatus } = require('../lib/status');
const {
  montarLinhaReserva,
  montarLinhaHospedeNovo,
  montarLinhaHospedeRecorrente,
} = require('../lib/reserva-dados');

// 🧹 Função para remover acentos, espaços extras e padronizar o nome
function limparTexto(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

module.exports = async (req, res) => {
  aplicarCors(req, res, 'GET, POST, PUT, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const sessao = await autenticar(req, res);
    if (!sessao) return;
    const spreadsheetId = sessao.spreadsheetId;

    // ==========================================
    // 1. LISTAR RESERVAS
    // ==========================================
    if (req.method === 'GET') {
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Base de Reservas!A:R'
      });

      const rows = (response.data.values || []).slice(1);

      const reservas = rows
        .filter(r => r && r[1])
        .map((r, i) => ({
          id: r[0] || i + 1,
          hospede: r[1] || '',
          valorDiaria: r[2] || '',
          valorEntrada: r[3] || '',
          formaPagamento: r[4] || '',
          valorTotal: r[5] || '',
          tipoCama: r[6] || '',
          quarto: r[7] || '',
          adultos: r[8] || '',
          criancas: r[9] || '',
          observacoes: r[10] || '',
          checkin: r[11] || '',
          checkout: r[12] || '',
          status: normalizarStatus(r[13]), // grafia legada (ex.: Líquidado) vira canônica
          dataProposta: r[14] || '',
          telefone: r[16] || '',
          cidade: r[17] || ''
        }));

      return res.status(200).json({
        success: true,
        data: reservas
      });
    }

    // ==========================================
    // 2. CRIAR RESERVA
    // ==========================================
    if (req.method === 'POST') {
      const body = req.body;

      const resp = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Base de Reservas!A:A'
      });

      const nextId = (resp.data.values || []).length;
      const hoje = new Date().toLocaleDateString('pt-BR');

      const linha = montarLinhaReserva(body, nextId, hoje);

      await sheets.spreadsheets.values.append({
        spreadsheetId: spreadsheetId,
        range: 'Base de Reservas!A:R',
        // RAW: dado do usuário nunca vira fórmula na planilha
        valueInputOption: 'RAW',
        resource: {
          values: [linha]
        }
      });

      // ==========================================
      // MOTOR DO PROGRAMA DE RELACIONAMENTO
      // ==========================================
      const respHospedes = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Hospedes!A:J'
      });

      const hospedes = (respHospedes.data.values || []).slice(1);

      const linhaIndex = hospedes.findIndex(h =>
        limparTexto(h[1]) === limparTexto(body.hospede)
      );

      if (linhaIndex === -1) {
        // HÓSPEDE NOVO
        const novoHospedeId = hospedes.length + 1;

        await sheets.spreadsheets.values.append({
          spreadsheetId: spreadsheetId,
          range: 'Hospedes!A:H',
          // RAW: dado do usuário nunca vira fórmula na planilha
          valueInputOption: 'RAW',
          resource: {
            values: [montarLinhaHospedeNovo(body, novoHospedeId, hoje)]
          }
        });
      } else {
        // HÓSPEDE RECORRENTE
        await sheets.spreadsheets.values.update({
          spreadsheetId: spreadsheetId,
          range: `Hospedes!A${linhaIndex + 2}:J${linhaIndex + 2}`,
          // RAW: dado do usuário nunca vira fórmula na planilha
          valueInputOption: 'RAW',
          resource: {
            values: [montarLinhaHospedeRecorrente(body, hospedes[linhaIndex], hoje)]
          }
        });
      }

      return res.status(201).json({
        success: true,
        message: 'Reserva criada!',
        id: nextId
      });
    }

    // ==========================================
    // 3. ATUALIZAR RESERVA (MUDAR STATUS)
    // ==========================================
    if (req.method === 'PUT') {
      const body = req.body;

      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Base de Reservas!A:A'
      });

      const rows = response.data.values || [];
      
      const linhaIndex = rows.findIndex(row => String(row[0]) === String(body.id));

      if (linhaIndex === -1) {
        return res.status(404).json({
          success: false,
          message: 'Reserva não encontrada'
        });
      }

      await sheets.spreadsheets.values.update({
        spreadsheetId: spreadsheetId,
        range: `Base de Reservas!N${linhaIndex + 1}`,
        // RAW: dado do usuário nunca vira fórmula na planilha
        valueInputOption: 'RAW',
        resource: {
          values: [[ normalizarStatus(body.status) || STATUS.LIQUIDADO ]]
        }
      });

      return res.status(200).json({
        success: true,
        message: 'Status da reserva atualizado com sucesso!'
      });
    }

    return res.status(405).json({
      error: 'Método não permitido'
    });

  } catch (error) {
    return res.status(500).json({
      error: 'Erro interno',
      details: error.message
    });
  }
};
