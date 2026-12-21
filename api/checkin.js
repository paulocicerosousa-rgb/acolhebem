const { sheets, obterPlanilhaIdPorEmail } = require('./_sheets');

function limparTexto(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function somenteDigitos(texto) {
  return String(texto || '').replace(/\D/g, '');
}

function formatarCPF(valor) {
  const d = somenteDigitos(valor);
  if (d.length === 11) {
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`;
  }
  return String(valor || '').trim();
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-user-email');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const email = req.headers['x-user-email'] || req.query.email || (req.body && req.body.email);
    const spreadsheetId = await obterPlanilhaIdPorEmail(email);

    // ==========================================
    // 1. BUSCAR RESERVAS PARA CHECK-IN (GET)
    // ==========================================
    if (req.method === 'GET') {
      const [respReservas, respHospedes] = await Promise.all([
        sheets.spreadsheets.values.get({
          spreadsheetId,
          range: 'Base de Reservas!A:S'
        }),
        sheets.spreadsheets.values.get({
          spreadsheetId,
          range: 'Hospedes!A:K'
        }).catch(() => ({ data: { values: [] } }))
      ]);

      // Monta mapa de CPF cadastrado na aba Hospedes (Coluna K)
      const hospedesRows = (respHospedes.data.values || []).slice(1);
      const cpfPorNome = {};
      hospedesRows.forEach(h => {
        if (h && h[1] && h[10]) {
          cpfPorNome[limparTexto(h[1])] = String(h[10]).trim();
        }
      });

      const rows = (respReservas.data.values || []).slice(1);
      let reservas = rows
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
          status: r[13] || '',
          dataProposta: r[14] || '',
          telefone: r[16] || '',
          cidade: r[17] || '',
          cpf: String(r[18] || '').trim() || cpfPorNome[limparTexto(r[1])] || ''
        }));

      const busca = String(req.query.busca || '').trim();
      if (busca) {
        const buscaTxt = limparTexto(busca);
        const buscaDig = somenteDigitos(busca);

        reservas = reservas.filter(item => {
          const bateNome = buscaTxt && limparTexto(item.hospede).includes(buscaTxt);
          const bateId = String(item.id).trim() === busca;
          const bateCpf =
            buscaDig.length >= 3 &&
            (somenteDigitos(item.cpf).includes(buscaDig) ||
              somenteDigitos(item.observacoes).includes(buscaDig));
          return bateNome || bateId || bateCpf;
        });
      }

      reservas.reverse(); // Mais recentes primeiro

      return res.status(200).json({
        success: true,
        data: reservas
      });
    }

    // ==========================================
    // 2. SALVAR / ATUALIZAR CPF DO HÓSPEDE (POST)
    // ==========================================
    if (req.method === 'POST') {
      const body = req.body || {};
      if (!body.id || !String(body.cpf || '').trim()) {
        return res.status(400).json({ error: 'Informe o ID da reserva e o CPF.' });
      }

      const cpfFormatado = formatarCPF(body.cpf);

      // Localiza a linha exata pelo ID (protegido contra linhas excluídas)
      const respRes = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: 'Base de Reservas!A:B'
      });
      const rows = (respRes.data.values || []).slice(1);
      const linhaIdx = rows.findIndex(r => String((r && r[0]) || '').trim() === String(body.id).trim());

      if (linhaIdx === -1) {
        return res.status(404).json({ error: 'Reserva não encontrada.' });
      }

      const linhaPlanilha = linhaIdx + 2;
      const nomeHospede = body.hospede || rows[linhaIdx][1] || '';

      // Usa RAW para não apagar zero à esquerda do CPF
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `Base de Reservas!S${linhaPlanilha}`,
        valueInputOption: 'RAW',
        resource: { values: [[cpfFormatado]] }
      });

      // Espelha o CPF também na aba Hospedes (Coluna K) para futuras buscas
      try {
        const respHosp = await sheets.spreadsheets.values.get({
          spreadsheetId,
          range: 'Hospedes!A:B'
        });
        const hospRows = (respHosp.data.values || []).slice(1);
        const hIdx = hospRows.findIndex(h => limparTexto(h && h[1]) === limparTexto(nomeHospede));

        if (hIdx !== -1) {
          await sheets.spreadsheets.values.update({
            spreadsheetId,
            range: `Hospedes!K${hIdx + 2}`,
            valueInputOption: 'RAW',
            resource: { values: [[cpfFormatado]] }
          });
        }
      } catch (errHosp) {
        console.error('Aviso: não foi possível espelhar CPF em Hospedes:', errHosp.message);
      }

      return res.status(200).json({
        success: true,
        message: 'CPF salvo com sucesso!',
        cpf: cpfFormatado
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
