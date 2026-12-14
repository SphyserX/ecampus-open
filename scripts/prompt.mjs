// Saisie au terminal sans écho (mot de passe, token).
import { createInterface } from 'node:readline';

export function readHidden(prompt) {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const rl = createInterface({ input: stdin });
    return new Promise((res) => rl.once('line', (l) => { rl.close(); res(l.trim()); }));
  }
  return new Promise((res) => {
    process.stdout.write(prompt);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let buf = '';
    const on = (chunk) => {
      for (const c of chunk) {
        if (c === '\u0004' && !buf) { // Ctrl+D sans rien de saisi : fin de saisie, comme readLine
          stdin.setRawMode(false); stdin.pause(); stdin.off('data', on);
          process.stdout.write('\n');
          return res(null);
        }
        if (c === '\r' || c === '\n' || c === '\u0004') {
          stdin.setRawMode(false); stdin.pause(); stdin.off('data', on);
          process.stdout.write('\n');
          return res(buf.replace(/\x1b\[[0-9;]*~/g, '').trim());
        }
        if (c === '\u0003') process.exit(130);
        if (c === '\u007f' || c === '\b') buf = buf.slice(0, -1);
        else buf += c;
      }
    };
    stdin.on('data', on);
  });
}

// Rend null si la saisie est fermée (Ctrl+D) avant la réponse.
export function readLine(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => {
    let answered = false;
    rl.question(prompt, (a) => { answered = true; rl.close(); res(a.trim()); });
    // Ctrl+C : même chemin qu'un SIGINT (le programme affiche son message et sort avec 130), pas une fausse « fin de saisie ».
    rl.on('SIGINT', () => { if (process.listenerCount('SIGINT')) process.emit('SIGINT'); else process.exit(130); });
    rl.on('close', () => { if (!answered) res(null); });
  });
}
