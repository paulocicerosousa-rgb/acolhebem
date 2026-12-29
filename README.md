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
