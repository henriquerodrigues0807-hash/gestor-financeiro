// Function serverless do Netlify: embrulha o app Express do server.ts.
// O Netlify chama /api/* -> /.netlify/functions/api/<rota>; aqui devolvemos o
// caminho original (/api/<rota>) para o Express responder normalmente.
import serverless from 'serverless-http';
import { connectLambda } from '@netlify/blobs';
import { app } from '../../server';

const BASE = '/.netlify/functions/api';
const adapted = serverless(app);

export const handler = async (event: any, context: any) => {
  // Modo Lambda compat (export const handler = Functions v1) nao recebe o
  // contexto do Netlify Blobs automaticamente: sem isto o getStore() falha
  // com MissingBlobsEnvironmentError e o servidor cai em "modo local",
  // perdendo os dados a cada instancia/funcao nova.
  if (event && typeof event.blobs === 'string') {
    try {
      connectLambda(event);
    } catch (err: any) {
      console.error('connectLambda falhou:', (err && err.message) || err);
    }
  }
  if (typeof event?.path === 'string' && event.path.startsWith(BASE)) {
    event.path = '/api' + event.path.slice(BASE.length);
  }
  if (typeof event?.rawPath === 'string' && event.rawPath.startsWith(BASE)) {
    event.rawPath = '/api' + event.rawPath.slice(BASE.length);
  }
  return adapted(event, context);
};
