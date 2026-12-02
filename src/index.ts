import { createServer } from 'node:http';
import { app } from './app.js';
import { config } from './config.js';
import { initSocket } from './lib/socket.js';

const server = createServer(app);
initSocket(server);

server.listen(config.port, () => {
  console.log(`SprintTrack API berjalan di http://localhost:${config.port}`);
});
