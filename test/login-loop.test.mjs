// Regressão do loop relatado em 29/12/2026 após o merge do PR #4:
// clicar numa funcionalidade mostrava a tela, mas rapidamente voltava
// a pedir login, repetindo sem parar e impedindo o uso.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const scriptPrincipal = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];
const PAGINAS = ['login', 'nova-reserva', 'pesquisa', 'mapa', 'painel-reservas',
  'hospedes', 'cafe', 'logbook', 'checkin', 'governanca', 'relatorios', 'ponto', 'snacks'];

function criarElemento(id = '') {
  const classes = new Set();
  const el = {
    id, value: '', textContent: '', innerHTML: '', dataset: {},
    style: { display: '', setProperty(n, v) { this[n] = v; }, removeProperty(n) { this[n] = ''; } },
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      contains: c => classes.has(c),
    },
    addEventListener() {}, setAttribute(n, v) { el[n] = v; }, getAttribute(n) { return el[n]; },
  };
  return el;
}

function tokenFalso(expSegundos, extra = {}) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64({
    email: 'hotelescola@ifce.edu.br', name: 'Hotel Escola IFCE', exp: expSegundos, ...extra,
  })}.assinatura`;
}

function criarAmbiente({ statusFetch = 200 } = {}) {
  const elementos = new Map();
  const paginas = PAGINAS.map(nome => {
    const el = criarElemento('page-' + nome);
    if (nome === 'login') el.style.display = 'flex';
    elementos.set(el.id, el);
    return el;
  });
  const ouvintes = {};
  const timers = [];
  const armazenamento = () => {
    const dados = new Map();
    return {
      getItem: k => (dados.has(k) ? dados.get(k) : null),
      setItem: (k, v) => dados.set(k, String(v)),
      removeItem: k => dados.delete(k),
    };
  };
  const ambiente = {
    promptsGoogle: 0,
    timers,
    chamadasCarregadoresIniciais: 0,
    loginVisivel: () => elementos.get('page-login').style.display !== 'none',
    toast: () => (elementos.get('toastMsg') || {}).textContent || '',
    dispararDOMContentLoaded: () => (ouvintes.DOMContentLoaded || []).forEach(fn => fn()),
  };
  const contexto = {
    console, atob, btoa,
    sessionStorage: armazenamento(),
    localStorage: armazenamento(),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    fetch: async () => ({
      status: statusFetch,
      ok: statusFetch >= 200 && statusFetch < 300,
      clone() { return this; },
      json: async () => statusFetch === 401
        ? { success: false, error: 'Sessão expirada ou inválida. Faça login novamente.' }
        : { success: true, data: [] },
    }),
    document: {
      getElementById(id) {
        if (!elementos.has(id)) elementos.set(id, criarElemento(id));
        return elementos.get(id);
      },
      querySelectorAll(sel) {
        if (sel === '.page') return paginas;
        if (sel === '.nav-item') return [];
        return [];
      },
      addEventListener(ev, fn) { (ouvintes[ev] = ouvintes[ev] || []).push(fn); },
    },
  };
  contexto.window = contexto;
  contexto.google = { accounts: { id: {
    initialize() {}, renderButton() {},
    prompt() { ambiente.promptsGoogle += 1; },
  } } };
  vm.createContext(contexto);
  vm.runInContext(scriptPrincipal, contexto);
  for (const nome of ['carregarGovernanca', 'carregarHospedes', 'carregarModuloSnacks',
    'carregarPainelReservas', 'carregarLogbook', 'buscarCheckin',
    'listarReservas', 'atualizarDisponibilidade']) contexto[nome] = () => {};
  contexto.renderMapa = () => {
    ambiente.chamadasCarregadoresIniciais += 1;
    return contexto.apiFetch('https://acolhebem-delta.vercel.app/api/reservas');
  };
  contexto.carregarGovernanca = () => { ambiente.chamadasCarregadoresIniciais += 1; };
  ambiente.contexto = contexto;
  return ambiente;
}

const expDaquiA = minutos => Math.floor(Date.now() / 1000) + minutos * 60;
const tick = () => new Promise(r => setImmediate(r));

test('401 repetido após relogin não reabre login em loop', async () => {
  const amb = criarAmbiente({ statusFetch: 401 });
  const { contexto } = amb;

  contexto.manipularLoginGoogle({ credential: tokenFalso(expDaquiA(55)) });
  contexto.showPage('mapa');
  await tick(); await tick();
  assert.equal(amb.loginVisivel(), true, 'primeiro 401 pede login uma vez');
  const promptsAposPrimeiro401 = amb.promptsGoogle;

  // Relogin com token novo: volta ao mapa, a API recusa de novo.
  // Não pode pedir login outra vez (loop): mostra o erro e para.
  contexto.manipularLoginGoogle({ credential: tokenFalso(expDaquiA(56)) });
  await tick(); await tick();
  assert.equal(amb.loginVisivel(), false, 'não reabre login após token novo recusado');
  assert.equal(amb.promptsGoogle, promptsAposPrimeiro401, 'não dispara prompt de novo');
  assert.match(amb.toast(), /servidor recusou|GOOGLE_CLIENT_ID/i);
});

test('renovação com o mesmo token não reagenda prompt em 1 segundo', () => {
  const amb = criarAmbiente();
  const { contexto } = amb;
  const token = tokenFalso(expDaquiA(4));
  contexto.manipularLoginGoogle({ credential: token });

  const primeira = amb.timers.find(t => t.ms <= 1000);
  assert.ok(primeira, 'token perto de vencer agenda renovação imediata');
  const qtdTimers = amb.timers.length;
  primeira.fn();
  // Google devolve o MESMO token (sem renovar de verdade).
  contexto.manipularLoginGoogle({ credential: token });
  const novos = amb.timers.slice(qtdTimers);
  assert.ok(novos.every(t => t.ms > 60 * 1000),
    `sem reagendamento imediato em loop: ${JSON.stringify(novos.map(t => t.ms))}`);
});

test('abertura da página sem login não chama API das telas', async () => {
  const amb = criarAmbiente({ statusFetch: 401 });
  amb.dispararDOMContentLoaded();
  await tick();
  assert.equal(amb.chamadasCarregadoresIniciais, 0);
});

test('GOOGLE_CLIENT_ID da Vercel com espaços/aspas é normalizado e padrão é aceito', () => {
  const padrao = '464344957062-99aleac4ketkoprpttoju7h1lnhegi35.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_ID = `  "${padrao}"  `;
  try {
    delete require.cache[require.resolve('../api/_auth.js')];
    const { clientIdsAceitos } = require('../api/_auth.js');
    assert.equal(typeof clientIdsAceitos, 'function');
    assert.deepEqual(clientIdsAceitos(), [padrao]);
  } finally {
    delete process.env.GOOGLE_CLIENT_ID;
    delete require.cache[require.resolve('../api/_auth.js')];
  }
});
