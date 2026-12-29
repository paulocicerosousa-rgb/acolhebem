import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { aplicarCors, criarAutenticador, extrairToken } = require('../api/_auth.js');

// Resposta falsa no estilo das funções serverless da Vercel.
function respostaFalsa() {
  return {
    statusCode: null,
    corpo: null,
    cabecalhos: {},
    status(codigo) {
      this.statusCode = codigo;
      return this;
    },
    json(corpo) {
      this.corpo = corpo;
      return this;
    },
    setHeader(nome, valor) {
      this.cabecalhos[nome] = valor;
    },
  };
}

function autenticadorCom(payload, planilhaPorEmail) {
  return criarAutenticador({
    verificarToken: async () => {
      if (payload instanceof Error) throw payload;
      return payload;
    },
    buscarPlanilha: async (email) => planilhaPorEmail[email] ?? null,
  });
}

test('sem token: 401 e nenhuma planilha é aberta', async () => {
  let buscou = false;
  const autenticar = criarAutenticador({
    verificarToken: async () => ({ email: 'hotel@exemplo.com', email_verified: true }),
    buscarPlanilha: async () => {
      buscou = true;
      return 'planilha-1';
    },
  });
  const res = respostaFalsa();
  const sessao = await autenticar({ headers: {} }, res);
  assert.equal(sessao, null);
  assert.equal(res.statusCode, 401);
  assert.equal(buscou, false);
});

test('header x-user-email forjado não autentica ninguém', async () => {
  const autenticar = autenticadorCom(
    { email: 'hotel@exemplo.com', email_verified: true },
    { 'hotel@exemplo.com': 'planilha-1' }
  );
  const res = respostaFalsa();
  const sessao = await autenticar(
    { headers: { 'x-user-email': 'hotel@exemplo.com' }, query: { email: 'hotel@exemplo.com' } },
    res
  );
  assert.equal(sessao, null);
  assert.equal(res.statusCode, 401);
});

test('token inválido ou expirado: 401', async () => {
  const autenticar = autenticadorCom(new Error('Token used too late'), {});
  const res = respostaFalsa();
  const sessao = await autenticar({ headers: { authorization: 'Bearer token-vencido' } }, res);
  assert.equal(sessao, null);
  assert.equal(res.statusCode, 401);
});

test('e-mail não verificado pelo Google: 401', async () => {
  const autenticar = autenticadorCom(
    { email: 'hotel@exemplo.com', email_verified: false },
    { 'hotel@exemplo.com': 'planilha-1' }
  );
  const res = respostaFalsa();
  const sessao = await autenticar({ headers: { authorization: 'Bearer token' } }, res);
  assert.equal(sessao, null);
  assert.equal(res.statusCode, 401);
});

test('e-mail válido mas não cadastrado na Master: 403, sem planilha padrão', async () => {
  const autenticar = autenticadorCom(
    { email: 'desconhecido@exemplo.com', email_verified: true },
    { 'hotel@exemplo.com': 'planilha-1' }
  );
  const res = respostaFalsa();
  const sessao = await autenticar({ headers: { authorization: 'Bearer token' } }, res);
  assert.equal(sessao, null);
  assert.equal(res.statusCode, 403);
});

test('e-mail cadastrado: libera e roteia para a planilha do hotel', async () => {
  const autenticar = autenticadorCom(
    { email: 'Hotel@Exemplo.com', email_verified: true },
    { 'hotel@exemplo.com': 'planilha-do-hotel' }
  );
  const res = respostaFalsa();
  const sessao = await autenticar({ headers: { authorization: 'Bearer token' } }, res);
  assert.deepEqual(sessao, { email: 'hotel@exemplo.com', spreadsheetId: 'planilha-do-hotel' });
  assert.equal(res.statusCode, null);
});

test('erro ao ler a Master: 500, sem liberar acesso', async () => {
  const autenticar = criarAutenticador({
    verificarToken: async () => ({ email: 'hotel@exemplo.com', email_verified: true }),
    buscarPlanilha: async () => {
      throw new Error('Sheets fora do ar');
    },
  });
  const res = respostaFalsa();
  const sessao = await autenticar({ headers: { authorization: 'Bearer token' } }, res);
  assert.equal(sessao, null);
  assert.equal(res.statusCode, 500);
});

test('extrairToken só aceita Authorization: Bearer', () => {
  assert.equal(extrairToken({ headers: { authorization: 'Bearer abc.def.ghi' } }), 'abc.def.ghi');
  assert.equal(extrairToken({ headers: { authorization: 'abc.def.ghi' } }), null);
  assert.equal(extrairToken({ headers: {} }), null);
});

test('CORS libera só a origem do próprio site', () => {
  const resOk = respostaFalsa();
  aplicarCors({ headers: { origin: 'https://acolhebem-delta.vercel.app' } }, resOk, 'GET, OPTIONS');
  assert.equal(resOk.cabecalhos['Access-Control-Allow-Origin'], 'https://acolhebem-delta.vercel.app');
  assert.equal(resOk.cabecalhos['Access-Control-Allow-Headers'], 'Content-Type, Authorization');

  const resEstranho = respostaFalsa();
  aplicarCors({ headers: { origin: 'https://site-malicioso.example' } }, resEstranho, 'GET, OPTIONS');
  assert.equal(resEstranho.cabecalhos['Access-Control-Allow-Origin'], undefined);
});
