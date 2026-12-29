const { sheets } = require('./_sheets');
const { aplicarCors, autenticar } = require('./_auth');
const { normalizarStatus, statusAtivo } = require('../lib/status');
const {
  gerarId,
  validarReserva,
  validarStatusInformado,
  encontrarConflito,
  encontrarPorChaveIdempotencia,
  encontrarHospede,
  responderErros,
} = require('../lib/validacao');
const {
  montarLinhaReserva,
  montarLinhaHospedeNovo,
  montarLinhaHospedeRecorrente,
} = require('../lib/reserva-dados');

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
      const body = req.body || {};

      // Validação no servidor: nada é gravado se algo estiver inválido.
      const erros = validarReserva(body);
      if (erros.length) return responderErros(res, erros);

      // Uma leitura só, o mais perto possível da escrita, para conferir
      // idempotência e conflito com os dados mais recentes da planilha.
      // Limite honesto: o Sheets não tem transação, então dois envios
      // simultâneos de aparelhos diferentes ainda podem passar juntos
      // nessa janela; a chave de idempotência cobre clique duplo/retry
      // do mesmo formulário, que era a causa das duplicatas reais.
      const resp = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Base de Reservas!A:R'
      });
      const linhas = (resp.data.values || []).slice(1);

      // Clique duplo/retry do mesmo envio: devolve a reserva já criada.
      const jaCriada = encontrarPorChaveIdempotencia(linhas, body.chaveIdempotencia);
      if (jaCriada) {
        return res.status(200).json({
          success: true,
          message: 'Reserva já registrada (envio repetido ignorado).',
          id: jaCriada.id,
          duplicada: true
        });
      }

      // Anti-overbooking no servidor (antes só existia na tela).
      const conflito = encontrarConflito(linhas, body);
      if (conflito) {
        return res.status(409).json({
          success: false,
          error: `O quarto ${body.quarto} já está reservado neste período (reserva ${conflito.id}, ${conflito.checkin} a ${conflito.checkout}).`,
          campo: 'quarto',
          conflito
        });
      }

      const novoId = gerarId('R');
      const hoje = new Date().toLocaleDateString('pt-BR');
      const linha = montarLinhaReserva(body, novoId, hoje);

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

      // Reaproveita cadastro existente pelo telefone ou pelo nome,
      // em vez de criar um segundo cadastro para a mesma pessoa.
      const linhaIndex = encontrarHospede(hospedes, {
        nome: body.hospede,
        telefone: body.telefone
      });

      if (linhaIndex === -1) {
        // HÓSPEDE NOVO
        await sheets.spreadsheets.values.append({
          spreadsheetId: spreadsheetId,
          range: 'Hospedes!A:H',
          // RAW: dado do usuário nunca vira fórmula na planilha
          valueInputOption: 'RAW',
          resource: {
            values: [montarLinhaHospedeNovo(body, gerarId('H'), hoje)]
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
        id: novoId
      });
    }

    // ==========================================
    // 3. ATUALIZAR RESERVA (MUDAR STATUS)
    // ==========================================
    if (req.method === 'PUT') {
      const body = req.body || {};

      if (!String(body.id || '').trim()) {
        return responderErros(res, [{ campo: 'id', mensagem: 'Informe o ID da reserva.' }]);
      }
      if (!String(body.status || '').trim()) {
        return responderErros(res, [{ campo: 'status', mensagem: 'Informe o novo status da reserva.' }]);
      }
      const statusErro = validarStatusInformado(body.status);
      if (statusErro) return responderErros(res, [statusErro]);
      const novoStatus = normalizarStatus(body.status);

      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: spreadsheetId,
        range: 'Base de Reservas!A:R'
      });

      const rows = response.data.values || [];
      const linhaIndex = rows.findIndex(row => String(row[0]) === String(body.id));

      if (linhaIndex === -1) {
        return res.status(404).json({
          success: false,
          message: 'Reserva não encontrada'
        });
      }

      // Reativar uma reserva cancelada/expirada/no-show precisa respeitar
      // o quarto: se outra reserva ativa pegou o período, recusa.
      const atual = rows[linhaIndex];
      if (!statusAtivo(atual[13]) && statusAtivo(novoStatus)) {
        const conflito = encontrarConflito(rows.slice(1), {
          quarto: atual[7],
          checkin: atual[11],
          checkout: atual[12],
          ignorarId: body.id
        });
        if (conflito) {
          return res.status(409).json({
            success: false,
            error: `Não dá para reativar: o quarto ${atual[7]} já está reservado neste período (reserva ${conflito.id}).`,
            campo: 'status',
            conflito
          });
        }
      }

      await sheets.spreadsheets.values.update({
        spreadsheetId: spreadsheetId,
        range: `Base de Reservas!N${linhaIndex + 1}`,
        // RAW: dado do usuário nunca vira fórmula na planilha
        valueInputOption: 'RAW',
        resource: {
          values: [[ novoStatus ]]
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
