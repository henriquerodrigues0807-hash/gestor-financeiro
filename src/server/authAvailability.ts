// Disponibilidade do banco na function serverless.
//
// Quando a hidratação do Netlify Blobs falha (ex.: "Failed to decode token:
// Token expired"), a instância continua com a semente local, que só tem o
// usuário legado. Nesse estado todo /api autenticado responderia 401, e o
// navegador apagaria a sessão do usuário logado. O certo é avisar que o
// serviço está indisponível (503): a sessão fica intacta e a próxima carga
// recupera tudo quando a plataforma voltar.
//
// Fora da function (dev local com arquivo em disco) nada muda.
export function bancoIndisponivelNaFunction(opcoes: {
  isServerless: boolean;
  temBanco: boolean;
}): boolean {
  return opcoes.isServerless && !opcoes.temBanco;
}
