const next = require('next');
const app = next({ dev: true, dir: './src' });
app.prepare().then(() => {
  const handle = app.getRequestHandler();
  const server = require('express')();
  server.get('*', (req, res) => {
    return handle(req, res);
  });
  server.listen(3000, (err) => {
    if (err) throw err;
    console.log('> Ready on http://localhost:3000');
  });
}).catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});