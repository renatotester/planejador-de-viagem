// Servidor local simples, só para desenvolvimento e testes.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const raiz = path.resolve('docs');
const tipos = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png',
};
const porta = process.env.PORT || 4173;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '/index.html');
  const caminho = path.join(raiz, url);
  if (!caminho.startsWith(raiz + path.sep)) return res.writeHead(403).end();
  try {
    const corpo = await readFile(caminho);
    res.writeHead(200, { 'Content-Type': tipos[path.extname(caminho)] ?? 'application/octet-stream' }).end(corpo);
  } catch {
    res.writeHead(404).end('Não encontrado');
  }
}).listen(porta, () => console.log(`Abra http://localhost:${porta}`));
