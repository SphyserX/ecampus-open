// Inspection de la WebView d'un APK de test par le protocole DevTools (WebView inspectable en debug seulement).
// Prérequis : adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>  (voir tools/webview.sh)
// node tools/cdp.mjs eval "<expression>"   -> résultat JSON
// node tools/cdp.mjs shot <fichier.png>     -> capture de la page
// node tools/cdp.mjs logs <secondes>        -> erreurs et messages console pendant N s
const [cmd, arg] = process.argv.slice(2);
const port = process.env.CDP_PORT || 9222;
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
// CDP_TARGET : début de l'adresse de la page visée (par défaut l'appli ; la page de connexion sinon).
const want = process.env.CDP_TARGET || 'https://localhost';
const page = targets.find((t) => t.type === 'page' && t.url.startsWith(want));
if (!page) { console.error(`Pas de page ${want} :`, targets.map((t) => t.url).join(', ')); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
  if (cmd === 'logs' && msg.method === 'Runtime.consoleAPICalled') console.log(`[${msg.params.type}]`, msg.params.args.map((a) => a.value ?? a.description).join(' '));
  if (cmd === 'logs' && msg.method === 'Runtime.exceptionThrown') console.log('[exception]', msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
if (cmd === 'eval') {
  const r = await send('Runtime.evaluate', { expression: arg, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails ?? r, null, 1));
} else if (cmd === 'shot') {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  (await import('node:fs')).writeFileSync(arg, Buffer.from(r.result.data, 'base64'));
  console.log(arg);
} else if (cmd === 'logs') {
  await send('Runtime.enable');
  await new Promise((r) => setTimeout(r, Number(arg || 5) * 1000));
}
ws.close();
