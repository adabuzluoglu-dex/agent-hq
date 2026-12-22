// A free port for a server the checks start: the system picks it. A random
// number in a fixed range sometimes hit a port in use, or one that fetch
// refuses to talk to at all (6000, 5060, 6665…).
import net from 'node:net';

export const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
