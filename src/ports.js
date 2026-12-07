import net from 'node:net';

function canConnect(port, host, timeout = 400) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeout, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

function canListen(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (err) => resolve(err.code !== 'EADDRINUSE'));
    server.listen(port, () => server.close(() => resolve(true)));
  });
}

/** True when something already occupies the TCP port on this machine. */
export async function isPortInUse(port) {
  if (await canConnect(port, '127.0.0.1')) return true;
  return !(await canListen(port));
}
