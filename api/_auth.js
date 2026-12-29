// 🔐 Autenticação verificada no servidor.
//
// Antes, as APIs confiavam no header "x-user-email" enviado pelo navegador,
// ou seja: quem soubesse o e-mail de um hotel acessava os dados dele sem
// login nenhum. Agora o navegador envia o ID token do Google (o "credential"
// do Google Identity Services) em "Authorization: Bearer <token>" e este
// módulo verifica o token com o Google antes de qualquer acesso:
//
//   - assinatura do token (chaves públicas do Google);
//   - audience (o token precisa ter sido emitido para ESTE aplicativo);
//   - emissor (accounts.google.com) e expiração;
//   - e-mail verificado pelo Google.
//
// Só depois disso o e-mail extraído do token é consultado na Planilha Master
// para descobrir a planilha do hotel. E-mail não cadastrado recebe 403 e
// NÃO existe mais planilha padrão de contingência.

// Client ID público do aplicativo (o mesmo que o front usa em
// public/index.html; client_id não é segredo). Em produção, defina a
// variável GOOGLE_CLIENT_ID na Vercel com o mesmo valor — ela tem prioridade
// sobre este padrão e permite trocar o aplicativo sem mexer no código.
const CLIENT_ID_PADRAO =
  '464344957062-99aleac4ketkoprpttoju7h1lnhegi35.apps.googleusercontent.com';

// Origens que podem chamar a API pelo navegador. O site e a API moram no
// mesmo domínio da Vercel; para testar de outro endereço (preview, domínio
// próprio, localhost), defina ALLOWED_ORIGINS na Vercel com as origens
// separadas por vírgula, ex.:
//   ALLOWED_ORIGINS=https://acolhebem-delta.vercel.app,http://localhost:3000
const ORIGENS_PADRAO = ['https://acolhebem-delta.vercel.app'];

// Normaliza o valor vindo da Vercel: espaços e aspas ao redor (erro
// comum ao colar a variável) faziam a audience divergir do token e o
// servidor recusava TODO login com 401, gerando loop de login no front.
function normalizarClientId(valor) {
  let texto = String(valor || '').trim();
  while (
    texto.length >= 2 &&
    ((texto.startsWith('"') && texto.endsWith('"')) ||
      (texto.startsWith("'") && texto.endsWith("'")))
  ) {
    texto = texto.slice(1, -1).trim();
  }
  return texto;
}

// Audiences aceitas: a variável da Vercel (normalizada) e o client ID
// público que o front usa. Aceitar o padrão também evita que um valor
// divergente na Vercel trave o hotel inteiro; os dois identificam o
// mesmo aplicativo do AcolheBem.
function clientIdsAceitos() {
  const doAmbiente = normalizarClientId(process.env.GOOGLE_CLIENT_ID);
  return [...new Set([doAmbiente, CLIENT_ID_PADRAO].filter(Boolean))];
}

function clientId() {
  return clientIdsAceitos()[0];
}

function origensPermitidas() {
  const doAmbiente = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origem) => origem.trim())
    .filter(Boolean);
  return doAmbiente.length > 0 ? doAmbiente : ORIGENS_PADRAO;
}

// CORS restrito às origens conhecidas (antes era '*', qualquer site).
function aplicarCors(req, res, metodos) {
  const origem = req.headers && req.headers.origin;
  if (origem && origensPermitidas().includes(origem)) {
    res.setHeader('Access-Control-Allow-Origin', origem);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', metodos);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

// Verificação real do ID token com o Google, usando a biblioteca que já
// vem com o googleapis (dependência atual do projeto). Carregada sob
// demanda para os testes poderem importar este módulo sem rede nem env.
async function verificarTokenComGoogle(token) {
  const { google } = require('googleapis');
  const cliente = new google.auth.OAuth2(clientId());
  const ticket = await cliente.verifyIdToken({
    idToken: token,
    audience: clientIdsAceitos(),
  });
  return ticket.getPayload();
}

function extrairToken(req) {
  const cabecalho = (req.headers && req.headers.authorization) || '';
  const correspondencia = /^Bearer\s+(.+)$/i.exec(cabecalho.trim());
  return correspondencia ? correspondencia[1].trim() : null;
}

// Fábrica do autenticador, com dependências injetáveis para teste:
//   verificarToken(token) -> payload do token (lança erro se inválido)
//   buscarPlanilha(email) -> id da planilha do hotel ou null se o e-mail
//                            não estiver cadastrado na Planilha Master
function criarAutenticador({ verificarToken, buscarPlanilha }) {
  return async function autenticar(req, res) {
    const token = extrairToken(req);
    if (!token) {
      res.status(401).json({
        success: false,
        error: 'Login necessário. Faça login com o Google para continuar.',
      });
      return null;
    }

    let payload;
    try {
      payload = await verificarToken(token);
    } catch (erro) {
      // Token inválido, expirado ou de outro aplicativo. Registra o
      // motivo (sem o token) para diagnosticar audience divergente.
      console.error('Falha ao verificar ID token:', erro && erro.message);
      res.status(401).json({
        success: false,
        error: 'Sessão expirada ou inválida. Faça login novamente.',
      });
      return null;
    }

    const email = String((payload && payload.email) || '').trim().toLowerCase();
    const emailVerificado =
      payload && (payload.email_verified === true || payload.email_verified === 'true');
    if (!email || !emailVerificado) {
      res.status(401).json({
        success: false,
        error: 'Sessão inválida. Faça login novamente.',
      });
      return null;
    }

    let spreadsheetId;
    try {
      spreadsheetId = await buscarPlanilha(email);
    } catch (erro) {
      console.error('Erro ao consultar a Planilha Master:', erro);
      res.status(500).json({
        success: false,
        error: 'Erro interno ao verificar o acesso. Tente novamente.',
      });
      return null;
    }

    if (!spreadsheetId) {
      res.status(403).json({
        success: false,
        error: 'Este e-mail não está cadastrado no AcolheBem. Fale com o administrador.',
      });
      return null;
    }

    return { email, spreadsheetId };
  };
}

// Autenticador usado pelas APIs em produção.
let autenticadorPadrao = null;
async function autenticar(req, res) {
  if (!autenticadorPadrao) {
    const { obterPlanilhaIdPorEmail } = require('./_sheets');
    autenticadorPadrao = criarAutenticador({
      verificarToken: verificarTokenComGoogle,
      buscarPlanilha: obterPlanilhaIdPorEmail,
    });
  }
  return autenticadorPadrao(req, res);
}

module.exports = {
  aplicarCors,
  autenticar,
  clientIdsAceitos,
  criarAutenticador,
  extrairToken,
  origensPermitidas,
};
