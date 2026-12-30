# AcolheBem

Plataforma de Gestão Hoteleira para hotéis pequenos. Front em
`public/index.html`, APIs serverless em `api/` (Vercel) e Google Sheets
como banco de dados, com uma Planilha Master roteando o e-mail logado
para a planilha de cada hotel.

## Autenticação

O login é com Google (Google Identity Services). O navegador envia o ID
token em `Authorization: Bearer <token>` e o servidor (`api/_auth.js`)
verifica o token com o Google antes de qualquer acesso: assinatura,
audience, emissor, expiração e e-mail verificado. Só então o e-mail do
token é consultado na Planilha Master. Sem token ou com token inválido:
`401`. E-mail não cadastrado na Master: `403` (não há planilha padrão).

## Variáveis de ambiente (Vercel)

| Variável | Para quê |
| --- | --- |
| `GOOGLE_CLIENT_EMAIL` | Conta de serviço que acessa as planilhas |
| `GOOGLE_PRIVATE_KEY` | Chave privada da conta de serviço |
| `GOOGLE_CLIENT_ID` | Client ID do login Google (o mesmo do front). Se não for definida, o servidor usa o client ID público que já está no front |
| `ALLOWED_ORIGINS` | Origens que podem chamar a API pelo navegador, separadas por vírgula. Se não for definida, só `https://acolhebem-delta.vercel.app` |

## Testes

```sh
npm test
```

## Convenções de dados

- **Status de reserva** são canônicos (`lib/status.js`): `Reservado`,
  `Pré-Reserva`, `Confirmado`, `Liquidado`, `Cortesia`, `Check-in`,
  `Check-out`, `No-show`, `Cancelado`, `Expirado`. Grafias legadas da
  planilha (ex.: `Líquidado`, `cancelada`) são normalizadas na leitura;
  `Cancelado`, `Expirado` e `No-show` não ocupam quarto.
- **Telefone e cidade** do hóspede vão nos campos próprios da reserva
  (colunas Q/R) e da aba `Hospedes` (C/D) — não nas observações.
- **Escrita nas planilhas** usa `RAW`: texto do usuário nunca vira
  fórmula. **Exibição** no front passa por `escHtml` antes de qualquer
  `innerHTML`.
- **Validação no servidor** (`lib/validacao.js`): as APIs de escrita
  recusam dado inválido com `400` indicando o campo, e reserva em
  quarto já ocupado no período com `409`. A trava anti-overbooking não
  depende mais só da tela.
- **Idempotência**: cada envio do formulário de reserva leva uma
  `chaveIdempotencia`, gravada na coluna P ("Campo livre") da reserva.
  Clique duplo ou retry com a mesma chave devolve a reserva já criada,
  sem duplicar. Limite: o Sheets não tem transação, então dois envios
  simultâneos de aparelhos diferentes ainda podem passar juntos na
  janela entre leitura e escrita.
- **IDs** de reservas e hóspedes novos são únicos e legíveis
  (`R-AAMMDDHHMMSS-XXXXXX`, `H-...`), gerados no servidor — não mais
  por contagem de linhas. IDs antigos não mudam.
- **Governança** (`api/governanca.js`, `lib/governanca.js`): o quarto
  fica sujo automaticamente quando a reserva ativa termina
  (check-out) e não há limpeza registrada depois dele. Ao arrumar, a
  pessoa da limpeza marca o quarto como limpo informando a
  configuração da arrumação — lista fechada: 1 a 6 solteiros, 1 casal,
  2 casais, 1 casal com 1, 2 ou 3 solteiros. Os registros ficam na aba
  própria `Governanca_Limpezas` (ID, quarto, configuração, quem,
  quando, check-out e reserva de referência), criada com cabeçalho na
  primeira utilização da tela; a aba manual antiga `Governança` não é
  tocada. Quarto ocupado não aceita marcação de limpeza (`409`) e
  configuração fora da lista é recusada (`400`). A seção **Movimento
  do dia** mostra, para a data escolhida (`GET /api/governanca?data=
  aaaa-mm-dd`, padrão hoje em America/Fortaleza, data inválida `400`
  no campo `data`), os check-outs do dia (recolher enxoval; ficarão
  sujos) e os check-ins do dia (preparar quartos) com quarto, hóspede,
  adultos, crianças e o estado atual de limpeza de cada quarto de
  chegada, além das quantidades do dia — para a limpeza priorizar de
  manhã quem chega e ainda não está limpo. Cancelada/expirada/no-show
  não entram nas listas.
- **Celular (responsivo)**: em telas de até 820px o menu lateral vira
  gaveta aberta pelo botão na barra superior e fecha ao navegar;
  formulários e grades empilham em uma coluna (resumos em duas),
  tabelas rolam dentro do próprio componente, botões e campos têm
  alvo de toque de pelo menos 44px e fonte de 16px nos campos (sem
  zoom automático no iOS). No computador o layout não muda. O menu
  também é navegável por teclado (foco visível, Enter/Espaço, Esc
  fecha a gaveta).
