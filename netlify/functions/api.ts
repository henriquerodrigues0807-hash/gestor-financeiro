// Function serverless do Netlify: embrulha o app Express do server.ts.
// O Netlify chama /api/* -> /.netlify/functions/api/<rota>; aqui devolvemos o
// caminho original (/api/<rota>) para o Express responder normalmente.
import serverless from 'serverless-http';
import { app } from '../../server';

const BASE = '/.netlify/functions/api';
const adapted = serverless(app);

export const handler = async (event: any, context: any) => {
  if (typeof event?.path === 'string' && event.path.startsWith(BASE)) {
    event.path = '/api' + event.path.slice(BASE.length);
  }
  if (typeof event?.rawPath === 'string' && event.rawPath.startsWith(BASE)) {
    event.rawPath = '/api' + event.rawPath.slice(BASE.length);
  }
  return adapted(event, context);
};
