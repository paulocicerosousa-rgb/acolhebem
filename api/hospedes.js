const { sheets } = require('./_sheets');
const { aplicarCors, autenticar } = require('./_auth');
const { gerarId, validarHospede, encontrarHospede, responderErros } = require('../lib/validacao');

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
    // 1. LISTAR HÓSPEDES
    // ==========================================
    if (req.method === 'GET') {
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Hospedes!A:G',
      });

      const rows = (response.data.values || []).slice(1);

      const hospedes = rows.map((r, i) => ({
        id: r[0] || i + 1,
        nome: r[1] || '',
        telefone: r[2] || '',
        cidade: r[3] || '',
        email: r[4] || '',
        dataCadastro: r[5] || '',
        totalHospedagem: r[6] || '0'
      }));

      return res.status(200).json({
        success: true,
        data: hospedes
      });
    }

    // ==========================================
    // 2. CADASTRAR HÓSPEDE
    // ==========================================
    if (req.method === 'POST') {
      const body = req.body || {};

      const erros = validarHospede(body);
      if (erros.length) return responderErros(res, erros);

      const resp = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Hospedes!A:J',
      });
      const existentes = (resp.data.values || []).slice(1);

      // Mesma pessoa (telefone ou nome) não ganha um segundo cadastro.
      const existenteIdx = encontrarHospede(existentes, {
        nome: body.nome,
        telefone: body.telefone
      });
      if (existenteIdx !== -1) {
        return res.status(200).json({
          success: true,
          message: 'Hóspede já cadastrado.',
          id: existentes[existenteIdx][0],
          duplicado: true
        });
      }

      const nextId = gerarId('H');
      const hoje = new Date().toLocaleDateString('pt-BR');

      const linha = [
        nextId,
        body.nome || '',
        body.telefone || '',
        body.cidade || '',
        body.email || '',
        hoje,
        1
      ];

      await sheets.spreadsheets.values.append({
        spreadsheetId: spreadsheetId,
        range: 'Hospedes!A:G',
        // RAW: dado do usuário nunca vira fórmula na planilha
        valueInputOption: 'RAW',
        resource: {
          values: [linha]
        }
      });

      return res.status(201).json({
        success: true,
        message: 'Hóspede cadastrado!',
        id: nextId
      });
    }

    // ==========================================
    // 3. EDITAR HÓSPEDE
    // ==========================================
    if (req.method === 'PUT') {
      const body = req.body || {};

      if (!String(body.id || '').trim()) {
        return responderErros(res, [{ campo: 'id', mensagem: 'Informe o ID do hóspede.' }]);
      }
      const erros = validarHospede(body);
      if (erros.length) return responderErros(res, erros);

      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Hospedes!A:G',
      });

      const rows = response.data.values || [];

      const linhaIndex = rows.findIndex(
        row => String(row[0]) === String(body.id)
      );

      if (linhaIndex === -1) {
        return res.status(404).json({
          success: false,
          message: 'Hóspede não encontrado'
        });
      }

      await sheets.spreadsheets.values.update({
        spreadsheetId: spreadsheetId,
        range: `Hospedes!A${linhaIndex + 1}:G${linhaIndex + 1}`,
        // RAW: dado do usuário nunca vira fórmula na planilha
        valueInputOption: 'RAW',
        resource: {
          values: [[
            body.id,
            body.nome || '',
            body.telefone || '',
            body.cidade || '',
            body.email || '',
            rows[linhaIndex][5] || '',
            rows[linhaIndex][6] || '0'
          ]]
        }
      });

      return res.status(200).json({
        success: true,
        message: 'Hóspede atualizado com sucesso!'
          });
    }

    return res.status(405).json({
      error: 'Método não permitido'
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      error: error.message
    });
  }
};
