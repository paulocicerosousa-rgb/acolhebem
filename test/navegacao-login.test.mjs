// Regressão do erro relatado em 29/12/2026: ao clicar numa
// funcionalidade (ex.: Mapa de Ocupação) a plataforma pedia login de
// novo e, depois de logar, a tela ficava dividida entre Nova Reserva
// (topo) e a funcionalidade clicada (embaixo).
//
// O teste executa o script real de public/index.html num DOM simulado
// mínimo, sem rede: fetch e Google são dublês controlados.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
// Primeiro script inline (autenticação + navegação + nova reserva).
const scriptPrincipal = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];

const PAGINAS = [
  'login', 'nova-reserva', 'pesquisa', 'mapa', 'painel-reservas',
  'hospedes', 'cafe', 'logbook', 'checkin', 'governanca',
  'relatorios', 'ponto', 'snacks',
];

function criarElemento(id = '') {
  const classes = new Set();
  const el = {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {
      display: '',
      setProperty(nome, valor) { this[nome] = valor; },
      removeProperty(nome) { this[nome] = ''; },
    },
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      contains: c => classes.has(c),
    },
    addEventListener() {},
    setAttribute(nome, valor) { el[nome] = valor; },
    getAttribute(nome) { return el[nome]; },
  };
  return el;
}

function tokenFalso(expSegundos) {
  const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64({
    email: 'hotelescola@ifce.edu.br',
    name: 'Hotel Escola IFCE',
    exp: expSegundos,
  })}.assinatura`;
}

function criarAmbiente({ tokenSalvo = '' } = {}) {
  const elementos = new Map();
  const paginas = PAGINAS.map(nome => {
    const el = criarElemento('page-' + nome);
    if (nome === 'login') { el.classList.add('active'); el.style.display = 'flex'; }
    elementos.set(el.id, el);
    return el;
  });
  const navItens = PAGINAS.filter(n => n !== 'login').map(nome => {
    const el = criarElemento();
    el['data-page'] = nome;
    el.dataset.page = nome;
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
  const sessionStorage = armazenamento();
  if (tokenSalvo) sessionStorage.setItem('AcolheBem_TokenGoogle', tokenSalvo);

  const ambiente = {
    promptsGoogle: 0,
    timers,
    paginasAtivas: () => paginas
      .filter(p => p.classList.contains('active'))
      .map(p => p.id.replace('page-', '')),
    loginVisivel: () => elementos.get('page-login').style.display !== 'none',
    dispararDOMContentLoaded: () => (ouvintes.DOMContentLoaded || []).forEach(fn => fn()),
  };

  const contexto = {
    console,
    atob,
    btoa,
    sessionStorage,
    localStorage: armazenamento(),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    fetch: async () => ({ status: 200, ok: true, json: async () => ({ success: true, data: [] }) }),
    document: {
      getElementById(id) {
        if (!elementos.has(id)) elementos.set(id, criarElemento(id));
        return elementos.get(id);
      },
      querySelectorAll(seletor) {
        if (seletor === '.page') return paginas;
        if (seletor === '.nav-item') return navItens;
        return [];
      },
      addEventListener(evento, fn) {
        (ouvintes[evento] = ouvintes[evento] || []).push(fn);
      },
    },
  };
  contexto.window = contexto;
  contexto.google = {
    accounts: {
      id: {
        initialize() {},
        renderButton() {},
        prompt() { ambiente.promptsGoogle += 1; },
      },
    },
  };
  vm.createContext(contexto);
  vm.runInContext(scriptPrincipal, contexto);
  // Carregadores definidos nos outros blocos de script da página.
  for (const nome of [
    'carregarGovernanca', 'carregarHospedes', 'carregarModuloSnacks',
    'carregarPainelReservas', 'carregarLogbook', 'buscarCheckin',
    'listarReservas', 'atualizarDisponibilidade',
  ]) contexto[nome] = () => {};
  ambiente.contexto = contexto;
  return ambiente;
}

const expDaquiA = minutos => Math.floor(Date.now() / 1000) + minutos * 60;

test('relogin volta para a tela clicada, sem dividir com Nova Reserva', () => {
  const amb = criarAmbiente();
  const { contexto } = amb;

  // Login inicial: só Nova Reserva visível, login escondido.
  contexto.manipularLoginGoogle({ credential: tokenFalso(expDaquiA(55)) });
  assert.deepEqual(amb.paginasAtivas(), ['nova-reserva']);
  assert.equal(amb.loginVisivel(), false);

  // Clica em Mapa de Ocupação: só o mapa.
  contexto.showPage('mapa');
  assert.deepEqual(amb.paginasAtivas(), ['mapa']);

  // Sessão expira e o login reaparece por cima.
  contexto.sessaoExpirou();
  assert.equal(amb.loginVisivel(), true);

  // Loga de novo: volta SÓ para o mapa (antes ficava nova-reserva + mapa).
  contexto.manipularLoginGoogle({ credential: tokenFalso(expDaquiA(55)) });
  assert.deepEqual(amb.paginasAtivas(), ['mapa']);
  assert.equal(amb.loginVisivel(), false);
});

test('navegar por todas as funcionalidades mantém uma tela só e não pede login', () => {
  const amb = criarAmbiente();
  const { contexto } = amb;
  contexto.manipularLoginGoogle({ credential: tokenFalso(expDaquiA(55)) });
  const promptsAposLogin = amb.promptsGoogle;

  for (const pagina of PAGINAS.filter(p => p !== 'login')) {
    contexto.showPage(pagina);
    assert.deepEqual(amb.paginasAtivas(), [pagina], `tela única em ${pagina}`);
    assert.equal(amb.loginVisivel(), false, `sem login ao abrir ${pagina}`);
  }
  assert.equal(amb.promptsGoogle, promptsAposLogin, 'navegação não dispara login');
});

test('recarregar a página com token válido não pede login de novo', () => {
  const amb = criarAmbiente({ tokenSalvo: tokenFalso(expDaquiA(55)) });
  amb.dispararDOMContentLoaded();
  assert.equal(amb.loginVisivel(), false);
  assert.deepEqual(amb.paginasAtivas(), ['nova-reserva']);
  assert.equal(amb.promptsGoogle, 0);
});

test('renovação silenciosa antes de expirar não mostra login nem troca de tela', () => {
  const amb = criarAmbiente();
  const { contexto } = amb;
  // Token válido por mais 10 minutos: a renovação deve ser agendada
  // para antes da expiração, sem esperar o 401.
  contexto.manipularLoginGoogle({ credential: tokenFalso(expDaquiA(10)) });
  contexto.showPage('mapa');

  const renovacao = amb.timers.find(t => t.ms > 0 && t.ms <= 10 * 60 * 1000);
  assert.ok(renovacao, 'renovação agendada antes da expiração');
  renovacao.fn();
  assert.equal(amb.loginVisivel(), false, 'renovar não abre a tela de login');

  // O Google devolve um token novo: a tela continua sendo só o mapa.
  contexto.manipularLoginGoogle({ credential: tokenFalso(expDaquiA(55)) });
  assert.deepEqual(amb.paginasAtivas(), ['mapa']);
  assert.equal(amb.loginVisivel(), false);
});
