const { google } = require('googleapis');

const auth = new google.auth.JWT(
  process.env.GOOGLE_CLIENT_EMAIL,
  null,
  String(process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  ['https://www.googleapis.com/auth/spreadsheets']
);

const sheets = google.sheets({ version: 'v4', auth });

// 🧭 ID da Planilha Master (a central de roteamento dos hotéis)
const MASTER_SPREADSHEET_ID = '1zqB7BXaihnwe5ZV8GMSCStmh8N-gsff9tdDSJ7OzFGk';

/**
 * Descobre o ID da planilha do hotel a partir do e-mail JÁ VERIFICADO
 * pelo login do Google (ver api/_auth.js). Retorna null quando o e-mail
 * não está cadastrado na Planilha Master — não existe mais planilha
 * padrão de contingência: e-mail desconhecido não acessa nada.
 * Erros de leitura da Master são propagados para quem chamou decidir.
 */
async function obterPlanilhaIdPorEmail(email) {
  if (!email) return null;

  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: MASTER_SPREADSHEET_ID,
    range: 'A2:C', // Busca os dados de Email, Nome e ID a partir da linha 2
  });

  const linhas = response.data.values || [];

  const linhaEncontrada = linhas.find(
    (linha) => linha[0] && linha[0].trim().toLowerCase() === email.trim().toLowerCase()
  );

  return linhaEncontrada && linhaEncontrada[2] ? linhaEncontrada[2] : null;
}

module.exports = { sheets, obterPlanilhaIdPorEmail };
