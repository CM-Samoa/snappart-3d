import http from 'http';

const port = Number(process.env.PORT || 18114);
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const url = req.url || '';
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && url.split('?')[0] === '/api/tags') {
      res.writeHead(200);
      res.end(JSON.stringify({
        models: [
          { name: 'gemma4:12b', model: 'gemma4:12b' },
          { name: 'mock:tiny', model: 'mock:tiny' },
        ],
      }));
      return;
    }
    if (req.method === 'POST' && url.split('?')[0] === '/api/chat') {
      res.writeHead(200);
      res.end(JSON.stringify({
        model: 'gemma4:12b',
        done: true,
        message: { role: 'assistant', content: JSON.stringify({ summary: 'Width set to 55 mm', w: 55 }) },
      }));
      return;
    }
    res.writeHead(404);
    res.end(JSON.stringify({ error: 'not found: ' + url }));
  });
});
server.listen(port, '127.0.0.1', () => {
  console.log('ollama mock on ' + port);
});
