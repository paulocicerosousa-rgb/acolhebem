const { sheets } = require('./_sheets');
const { aplicarCors, autenticar } = require('./_auth');
const { gerarId, validarProduto, validarVenda, responderErros } = require('../lib/validacao');

function parseValor(val) {
  if (typeof val === 'number') return val;
  const limpo = String(val || '0')
    .replace('R$', '')
    .replace(/\s+/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  const num = parseFloat(limpo);
  return isNaN(num) ? 0 : num;
}

function normalizarTexto(txt) {
  return String(txt || '').trim().toLowerCase();
}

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
    // 1. CONSULTAR PRODUTOS OU VENDAS (GET)
    // ==========================================
    if (req.method === 'GET') {
      const tipo = req.query.tipo || 'produtos';

      if (tipo === 'vendas') {
        const respVendas = await sheets.spreadsheets.values.get({
          spreadsheetId,
          range: 'Vendas_Consumo!A:K'
        });

        const rows = (respVendas.data.values || []).slice(1);
        const vendas = rows
          .filter(r => r && r[4])
          .map((r, i) => ({
            id: r[0] || i + 1,
            dataHora: r[1] || '',
            idReserva: r[2] || '',
            hospedeQuarto: r[3] || '',
            produto: r[4] || '',
            quantidade: parseInt(r[5], 10) || 0,
            precoUnitario: parseValor(r[6]),
            valorTotal: parseValor(r[7]),
            statusPagamento: r[8] || '',
            formaPagamento: r[9] || '',
            responsavel: r[10] || ''
          }));

        return res.status(200).json({ success: true, data: vendas });
      }

      // Padrão: busca produtos e calcula vendidos/estoque atual
      const [respProd, respVendas] = await Promise.all([
        sheets.spreadsheets.values.get({
          spreadsheetId,
          range: 'Produtos_Estoque!A:E'
        }),
        sheets.spreadsheets.values.get({
          spreadsheetId,
          range: 'Vendas_Consumo!E:F'
        })
      ]);

      const prodRows = (respProd.data.values || []).slice(1);
      const vendasRows = (respVendas.data.values || []).slice(1);

      const totaisVendidos = {};
      vendasRows.forEach(v => {
        const nomeProd = normalizarTexto(v[0]);
        const qtd = parseInt(v[1], 10) || 0;
        if (nomeProd) {
          totaisVendidos[nomeProd] = (totaisVendidos[nomeProd] || 0) + qtd;
        }
      });

      const produtos = prodRows
        .filter(r => r && r[2])
        .map((r, i) => {
          const nome = String(r[2]).trim();
          const preco = parseValor(r[3]);
          const estoqueInicial = parseInt(r[4], 10) || 0;
          const vendidos = totaisVendidos[normalizarTexto(nome)] || 0;
          const estoqueAtual = estoqueInicial - vendidos;

          return {
            id: r[0] || i + 1,
            categoria: r[1] || 'Snacks',
            nome,
            preco,
            estoqueInicial,
            vendidos,
            estoqueAtual
          };
        });

      return res.status(200).json({ success: true, data: produtos });
    }

    // ==========================================
    // 2. SALVAR PRODUTO/ESTOQUE OU REGISTRAR VENDA (POST)
    // ==========================================
    if (req.method === 'POST') {
      const body = req.body || {};

      // A) Gerente da cozinha cadastrando ou repondo estoque/preço
      if (body.acao === 'salvar_produto') {
        const erros = validarProduto(body);
        if (erros.length) return responderErros(res, erros);

        const nome = String(body.nome || '').trim();
        const categoria = String(body.categoria || 'Snacks').trim();
        const preco = parseValor(body.preco);
        const estoqueComprado = parseInt(body.estoqueComprado, 10) || 0;

        const resp = await sheets.spreadsheets.values.get({
          spreadsheetId,
          range: 'Produtos_Estoque!A:E'
        });

        const rows = resp.data.values || [];
        const idxExistente = rows.findIndex(
          (r, idx) => idx > 0 && normalizarTexto(r[2]) === normalizarTexto(nome)
        );

        if (idxExistente !== -1) {
          const linhaAtual = rows[idxExistente];
          const estoqueAnterior = parseInt(linhaAtual[4], 10) || 0;
          const novoEstoqueTotal = estoqueAnterior + estoqueComprado;
          const linhaPlanilha = idxExistente + 1;

          await sheets.spreadsheets.values.update({
            spreadsheetId,
            range: `Produtos_Estoque!B${linhaPlanilha}:E${linhaPlanilha}`,
            // RAW: dado do usuário nunca vira fórmula na planilha
            valueInputOption: 'RAW',
            resource: {
              values: [[
                categoria || linhaAtual[1] || 'Snacks',
                nome,
                preco > 0 ? preco : parseValor(linhaAtual[3]),
                novoEstoqueTotal
              ]]
            }
          });

          return res.status(200).json({ success: true, message: 'Estoque e preço atualizados!' });
        }

        const nextId = gerarId('P');
        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: 'Produtos_Estoque!A:E',
          // RAW: dado do usuário nunca vira fórmula na planilha
          valueInputOption: 'RAW',
          resource: {
            values: [[nextId, categoria, nome, preco, estoqueComprado]]
          }
        });

        return res.status(201).json({ success: true, message: 'Produto cadastrado!' });
      }

      // B) Recepção registrando venda para hóspede
      if (body.acao === 'registrar_venda') {
        const erros = validarVenda(body);
        if (erros.length) return responderErros(res, erros);

        const produtoNome = String(body.produto || '').trim();
        const quantidade = parseInt(body.quantidade, 10) || 0;
        const idReserva = String(body.idReserva || '').trim();
        const hospedeQuarto = String(body.hospedeQuarto || '').trim();
        const statusPagamento = String(body.statusPagamento || 'Pendente / Check-out').trim();
        const formaPagamento = String(body.formaPagamento || 'Na Conta (Check-out)').trim();
        const responsavel = String(body.responsavel || 'Recepção').trim();

        const [respProd, respVendas] = await Promise.all([
          sheets.spreadsheets.values.get({
            spreadsheetId,
            range: 'Produtos_Estoque!A:E'
          }),
          sheets.spreadsheets.values.get({
            spreadsheetId,
            range: 'Vendas_Consumo!A:K'
          })
        ]);

        const prodRows = (respProd.data.values || []).slice(1);
        const prodEncontrado = prodRows.find(r => normalizarTexto(r[2]) === normalizarTexto(produtoNome));

        if (!prodEncontrado) {
          return res.status(404).json({ success: false, error: 'Produto não encontrado no estoque.' });
        }

        const precoUnitario = parseValor(prodEncontrado[3]);
        const estoqueInicial = parseInt(prodEncontrado[4], 10) || 0;

        const vendasRows = (respVendas.data.values || []).slice(1);
        const jaVendido = vendasRows.reduce((acc, v) => {
          if (normalizarTexto(v[4]) === normalizarTexto(produtoNome)) {
            return acc + (parseInt(v[5], 10) || 0);
          }
          return acc;
        }, 0);

        const estoqueDisponivel = estoqueInicial - jaVendido;
        if (quantidade > estoqueDisponivel) {
          return res.status(400).json({
            success: false,
            error: `Estoque insuficiente. Disponível: ${estoqueDisponivel} unidade(s).`
          });
        }

        const nextId = gerarId('V');
        const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Fortaleza' });
        const valorTotal = Number((precoUnitario * quantidade).toFixed(2));

        const novaLinha = [
          nextId,
          agora,
          idReserva,
          hospedeQuarto,
          produtoNome,
          quantidade,
          precoUnitario,
          valorTotal,
          statusPagamento,
          formaPagamento,
          responsavel
        ];

        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: 'Vendas_Consumo!A:K',
          // RAW: dado do usuário nunca vira fórmula na planilha
          valueInputOption: 'RAW',
          resource: {
            values: [novaLinha]
          }
        });

        return res.status(201).json({ success: true, message: 'Venda registrada!', id: nextId });
      }

      return res.status(400).json({ success: false, error: 'Ação inválida.' });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: 'Erro interno',
      details: error.message
    });
  }
};
