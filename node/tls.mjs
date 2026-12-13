// fetch avec des autorités de certification en plus des racines système : pour un serveur qui n'envoie pas son certificat
// intermédiaire (emploi du temps, ScoDoc). La vérification n'est jamais désactivée. Réponses lues en entier, redirections non suivies.
import https from 'node:https';
import http from 'node:http';
import tls from 'node:tls';

export function fetchWithCa(extraPems) {
  const ca = [...tls.rootCertificates, ...extraPems];
  return (url, init = {}) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, { method: init.method || 'GET', headers: init.headers, ca, signal: init.signal }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) v.forEach((x) => headers.append(k, x)); else if (v != null) headers.set(k, v);
        }
        const nullBody = [101, 204, 205, 304].includes(res.statusCode);
        resolve(new Response(nullBody ? null : Buffer.concat(chunks), { status: res.statusCode, headers }));
      });
    });
    req.on('error', reject);
    if (init.body) req.write(init.body);
    req.end();
  });
}
