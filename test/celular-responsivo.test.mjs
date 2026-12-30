// Tela boa no celular (responsividade), pedido por Paulo em 30/12/2026:
// a equipe usa o sistema no telefone circulando pelo hotel. As regras
// abaixo travam o essencial em ~360px sem mudar o computador.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const media = html.slice(html.indexOf('@media (max-width:820px)'), html.indexOf('@media (max-width:420px)'));

test('menu vira gaveta no celular e fecha ao navegar', () => {
  assert.match(html, /class="mobile-bar"/);
  assert.match(html, /id="menuBtn"[^>]*aria-expanded="false"/);
  assert.match(media, /\.sidebar\{position:fixed[^}]*transform:translateX\(-105%\)/);
  assert.match(media, /body\.menu-aberto \.sidebar\{transform:translateX\(0\)\}/);
  assert.match(html, /function alternarMenu\(\)/);
  assert.match(html, /function showPage\(id\) \{\s*fecharMenu\(\);/);
  // No computador a barra do celular não aparece.
  assert.match(html, /\.mobile-bar\{display:none\}/);
});

test('grades e formulário empilham sem estourar a largura', () => {
  assert.match(media, /\.cols-2,\.cols-3,\.cols-4\{grid-template-columns:1fr\}/);
  assert.match(media, /\.cards-4\{grid-template-columns:repeat\(2,1fr\)\}/);
  assert.match(media, /\.cards-3,\.cards-2\{grid-template-columns:1fr\}/);
  assert.match(media, /\.avail-grid\{grid-template-columns:repeat\(2,1fr\)\}/);
  // Movimento do dia nunca exige mais que a tela (era minmax(320px,...)).
  assert.match(html, /\.gov-mov-grid\{[^}]*minmax\(min\(320px,100%\),1fr\)/);
  assert.doesNotMatch(html, /minmax\(320px,1fr\)/);
  assert.match(html, /class="gov-mov-grid"/);
  assert.match(html, /class="gov-grid"/);
});

test('tabelas rolam dentro do componente, não na página', () => {
  assert.match(media, /\.table-wrap\{overflow-x:auto/);
  assert.match(media, /#page-painel-reservas table,#page-hospedes table\{display:block;overflow-x:auto/);
  assert.match(media, /\.main\{[^}]*min-width:0/);
});

test('toque confortável, fonte sem zoom forçado e foco visível', () => {
  assert.match(media, /\.btn\{min-height:44px/);
  assert.match(media, /\.nav-item\{min-height:48px/);
  assert.match(media, /input,select,textarea\{font-size:16px !important;min-height:44px/);
  assert.match(html, /:focus-visible\{outline:3px solid var\(--orange\)/);
  assert.match(html, /item\.setAttribute\('tabindex', '0'\)/);
});

test('modal, toast e login cabem na tela do celular', () => {
  assert.match(media, /\.modal\{width:calc\(100vw - 24px\)/);
  assert.match(media, /\.toast\{left:12px;right:12px/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1\.0">/);
});
