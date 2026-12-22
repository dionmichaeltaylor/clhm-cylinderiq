// Local-only mail server for ReportMailFixtures.swift. It never relays anything.
import net from 'node:net';
import { createHash } from 'node:crypto';
const expected = createHash('sha256').update(Buffer.alloc(3_000_000, 0x41)).digest('hex');
net.createServer(socket => {
  let buffer = '', data = false, drop = false;
  const say = text => socket.write(text + '\r\n');
  socket.on('error', () => {});
  socket.setEncoding('latin1');
  say('220 fake ready');
  socket.on('data', chunk => {
    buffer += chunk;
    for (;;) {
      if (data) {
        const end = buffer.indexOf('\r\n.\r\n');
        if (end < 0) return;
        const message = buffer.slice(0, end + 2);
        buffer = buffer.slice(end + 5); data = false;
        if (drop) return socket.destroy();
        const [headers] = message.split('\r\n\r\n');
        const file = /filename="([^"]+)"\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/.exec(message);
        const hash = file && createHash('sha256').update(Buffer.from(file[2], 'base64')).digest('hex');
        const video = /filename="DV-01 Rod inspection\.mp4"\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/.exec(message);
        const good = hash === expected && video && Buffer.from(video[1], 'base64').equals(Buffer.alloc(1000, 0x42)) &&
          /multipart\/alternative/.test(message) && file[1] === 'Job 91001-01 - Disassembly inspection.pdf' && !/^Bcc:/mi.test(headers) &&
          /^To: a@example\.com,\r\n b@example\.org\r$/m.test(headers) && !/[^\r]\n/.test(message);
        say(good ? '250 queued' : '554 wrong message');
        continue;
      }
      const end = buffer.indexOf('\r\n');
      if (end < 0) return;
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
      if (line.startsWith('EHLO')) say('250-fake\r\n250-SIZE 35882577\r\n250 AUTH PLAIN');
      else if (line.startsWith('AUTH PLAIN ')) {
        const [, , password] = Buffer.from(line.slice(11), 'base64').toString().split('\0');
        say(password === 'right' ? '235 ok' : '535 bad credentials');
      } else if (line.startsWith('MAIL FROM:')) say('250 ok');
      else if (line.startsWith('RCPT TO:')) { drop ||= line.includes('drop@'); say(line.includes('reject@') ? '550 no' : '250 ok'); }
      else if (line === 'DATA') { data = true; say('354 go'); }
      else if (line === 'QUIT') { say('221 bye'); socket.end(); }
      else say('500 what');
    }
  });
}).listen(2525, '127.0.0.1', () => console.log('fake mail server ready'));
