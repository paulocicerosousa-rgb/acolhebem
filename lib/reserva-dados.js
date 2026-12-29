const { STATUS, normalizarStatus } = require('./status');

// Montagem das linhas gravadas nas planilhas, separada da API para poder
// ser testada sem Google Sheets. Colunas conforme o cabeçalho real:
// Base de Reservas A:R e Hospedes A:J (ver mapeamento do banco).

function texto(valor) {
  return String(valor == null ? '' : valor).trim();
}

// Linha da aba "Base de Reservas" (A:R). Telefone (Q) e cidade (R) são
// campos próprios: antes o front não os enviava e o telefone acabava
// embutido nas Observações, deixando as colunas vazias.
function montarLinhaReserva(body, id, hoje) {
  const dados = body || {};
  return [
    id,
    texto(dados.hospede),
    dados.valorDiaria || '',
    dados.valorEntrada || '',
    texto(dados.formaPagamento),
    dados.valorTotal || '',
    texto(dados.tipoCama),
    dados.quarto || '',
    dados.adultos || '',
    dados.criancas || '',
    texto(dados.observacoes),
    texto(dados.checkin),
    texto(dados.checkout),
    normalizarStatus(dados.status) || STATUS.RESERVADO,
    hoje,
    // Coluna P ("Campo livre", vazia em 100% das linhas no mapeamento):
    // guarda a chave de idempotência do envio para o servidor reconhecer
    // clique duplo/retry e não criar a reserva duas vezes.
    texto(dados.chaveIdempotencia),
    texto(dados.telefone),
    texto(dados.cidade),
  ];
}

// Linha de hóspede novo na aba "Hospedes" (A:H), já com telefone e cidade.
function montarLinhaHospedeNovo(body, id, hoje) {
  const dados = body || {};
  return [
    id,
    texto(dados.hospede),
    texto(dados.telefone),
    texto(dados.cidade),
    '',
    hoje,
    1,
    hoje,
  ];
}

// Linha de hóspede recorrente (A:J): soma a hospedagem e atualiza
// telefone/cidade quando a reserva traz valores novos, sem apagar os
// que já estavam cadastrados quando vêm vazios.
function montarLinhaHospedeRecorrente(body, linhaAtual, hoje) {
  const dados = body || {};
  const atual = linhaAtual || [];
  const totalAnterior = parseInt(atual[6], 10) || 0;
  return [
    atual[0] || '',
    atual[1] || '',
    texto(dados.telefone) || atual[2] || '',
    texto(dados.cidade) || atual[3] || '',
    atual[4] || '',
    atual[5] || '',
    totalAnterior + 1,
    hoje,
    atual[8] || '',
    atual[9] || '',
  ];
}

module.exports = {
  montarLinhaReserva,
  montarLinhaHospedeNovo,
  montarLinhaHospedeRecorrente,
};
