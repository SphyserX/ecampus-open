// Message court en bas de l'écran (une action facultative). toast('') le retire.
let el = null, timer = null;
export function toast(text, { action = null, onaction = null, ms = 4000 } = {}) {
  el ??= Object.assign(document.body.appendChild(document.createElement('div')), { className: 'toast', role: 'status' });
  clearTimeout(timer);
  el.textContent = ''; // replaceChildren() n'existe qu'à partir de Chrome 86 (WebView ancienne d'Android 8 à 10)
  if (!text) { el.classList.remove('on'); return; }
  el.append(text);
  if (action) {
    const b = el.appendChild(document.createElement('button'));
    b.textContent = action;
    b.onclick = () => { el.classList.remove('on'); onaction?.(); };
  }
  el.classList.add('on');
  timer = setTimeout(() => el.classList.remove('on'), action ? ms * 2 : ms);
}
