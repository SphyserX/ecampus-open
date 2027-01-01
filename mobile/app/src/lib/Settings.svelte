<script>
  import Sheet from '../../../../ui/Sheet.svelte';
  import ChannelRow from '../../../../ui/ChannelRow.svelte';
  import GithubPill from '../../../../ui/GithubPill.svelte';
  import { app, startSync, loadOverview } from './store.svelte.js';
  import ThemeRows from '../../../../ui/ThemeRows.svelte';
  import { ui } from './store.svelte.js';
  import { syncAgo, bytes, importSummary } from '../../../../ui/format.js';
  import { toast } from './toast.js';
  import { saveDocument, openDocument } from '../../../platform/capacitor.mjs';
  import { notifyState, askNotify, askExact, backgroundHours, setBackgroundHours } from '../../../platform/notify.mjs';
  import { update, checkUpdate, installUpdate, setChannel } from './update.svelte.js';

  let { open = false, onclose } = $props();
  const build = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(__BUILD__)).replace(':', 'h');
  const expired = $derived(/invalidtoken/.test(app.data?.sync?.error ?? ''));
  let confirmOut = $state(false);

  // Rappels : seuils des devoirs et des DS, nouveautés ; autorisations Android (notifications, alarmes à l'heure).
  let prefs = $state(null);
  let perm = $state(null);
  async function loadPrefs() {
    prefs = await fetch('/api/notif-prefs').then((r) => r.json()).catch(() => null);
    perm = await notifyState().catch(() => null);
  }
  $effect(() => { if (open) loadPrefs(); });
  // Synchro en arrière-plan (appli fermée) : intervalle en heures, 0 = désactivée.
  let bg = $state(null);
  $effect(() => { if (open) backgroundHours().then((h) => (bg = h)).catch(() => (bg = null)); });
  const BG = [[0, 'Non'], [1, '1 h'], [3, '3 h'], [6, '6 h']];
  async function setBg(h) { bg = await setBackgroundHours(h).catch(() => bg); }
  async function save(patch) {
    const prev = prefs;
    prefs = { ...prefs, ...patch };
    const r = await fetch('/api/notif-prefs', { method: 'PUT', body: JSON.stringify({ assign: prefs.assign, exam: prefs.exam, news: prefs.news, grades: prefs.grades, absences: prefs.absences, ann: prefs.ann, msg: prefs.msg, edt: prefs.edt }) });
    prefs = r.ok ? await r.json() : prev;
  }
  const toggle = (key, tok) => save({ [key]: prefs[key].includes(tok) ? prefs[key].filter((x) => x !== tok) : [...prefs[key], tok] });
  const chip = (t) => t.replace(/d$/, ' j').replace(/h$/, ' h').replace(/m$/, ' min');
  async function enableNotify() {
    await askNotify().catch(() => {});
    perm = await notifyState();
    if (perm.display === 'granted') { await fetch('/api/notif-prefs', { method: 'PUT', body: '{}' }); toast('Rappels activés.'); } else toast('Notifications refusées : à autoriser dans les réglages Android de l\'appli.');
  }
  async function enableExact() { await askExact().catch(() => {}); perm = await notifyState(); await fetch('/api/notif-prefs', { method: 'PUT', body: '{}' }); }

  // Fichiers hors ligne : espace utilisé, Wi-Fi seulement, tout supprimer.
  let files = $state(null);
  const loadFiles = async () => { files = await fetch('/api/files/usage').then((r) => r.json()).catch(() => null); };
  $effect(() => { if (open) loadFiles(); });
  async function setWifi(on) { files = await (await fetch('/api/files/settings', { method: 'PUT', body: JSON.stringify({ wifiOnly: on }) })).json(); }
  const creds = $derived(app.data?.setup?.creds ?? null);
  let confirmForget = $state(false);
  // Efface identifiant, mot de passe et bulletin ; la connexion à eCampus reste.
  async function forget() {
    await fetch('/api/credentials', { method: 'DELETE' });
    confirmForget = false;
    ui.keep = false;
    await loadOverview();
    ui.rev++;
    toast('Identifiants et notes effacés de ce téléphone.');
  }
  async function deleteAll() { await fetch('/api/files', { method: 'DELETE' }); await loadFiles(); ui.rev++; toast('Fichiers supprimés du téléphone.'); }

  // Notes et tâches perso : export dans un fichier choisi, import d'un export (la version la plus récente l'emporte).
  async function exportNotes() {
    const data = await (await fetch('/api/notes/export')).json();
    const n = data.notes.length, t = data.tasks.length;
    if (!n && !t && !data.aliases.length) { toast('Aucune note ni tâche à exporter.'); return; }
    try { await saveDocument(`notes-ecampus-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2)); toast(`Exporté : ${n} note${n > 1 ? 's' : ''}${t ? `, ${t} tâche${t > 1 ? 's' : ''}` : ''}.`); } catch (e) { if (e.code !== 'cancelled') toast(e.code === 'noapp' ? e.message : 'Export impossible.'); }
  }
  async function importNotes() {
    let text;
    try { text = await openDocument(); } catch (e) { if (e.code !== 'cancelled') toast(e.code === 'noapp' ? e.message : 'Lecture du fichier impossible.'); return; }
    const r = await fetch('/api/notes/import', { method: 'POST', body: text });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast(j.error ?? 'Import impossible.'); return; }
    toast(importSummary(j), { ms: 6000 });
    ui.rev++; loadOverview();
  }

  // Déconnexion : jeton effacé et toutes les données locales supprimées (devoirs, notes et tâches perso comprises).
  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    confirmOut = false;
    onclose?.();
    await loadOverview();
    ui.token = true;
  }
</script>

<Sheet {open} {onclose} title="Réglages" wide>
  <h3 class="setlabel">Rappels</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">Notifications<span class="hint" class:on={perm?.display === 'granted'}>{perm?.display === 'granted' ? 'Autorisées sur ce téléphone' : 'Désactivées : aucun rappel ne s\'affichera'}</span></span>
      {#if perm && perm.display !== 'granted'}<button class="tbtn" onclick={enableNotify}>Autoriser</button>{/if}
    </div>
    {#if perm?.display === 'granted' && perm.exact !== 'granted'}
      <div class="setrow">
        <span class="lb">Rappels à l'heure exacte<span class="hint">Sans cette autorisation, Android peut retarder un rappel de quelques minutes</span></span>
        <button class="tbtn" onclick={enableExact}>Autoriser</button>
      </div>
    {/if}
    {#if prefs}
      <div class="setgroup">
        <span class="lb">Avant un devoir<span class="hint">Tant qu'il n'est pas rendu</span></span>
        <div class="chips" role="group" aria-label="Rappels avant un devoir">
          {#each prefs.presets.assign as t}<button aria-pressed={prefs.assign.includes(t)} onclick={() => toggle('assign', t)}>{chip(t)}</button>{/each}
        </div>
      </div>
      <div class="setgroup">
        <span class="lb">Avant un DS ou une soutenance<span class="hint">D'après l'emploi du temps</span></span>
        <div class="chips" role="group" aria-label="Rappels avant un DS ou une soutenance">
          {#each prefs.presets.exam as t}<button aria-pressed={prefs.exam.includes(t)} onclick={() => toggle('exam', t)}>{chip(t)}</button>{/each}
        </div>
      </div>
      <div class="setrow">
        <span class="lb">Nouveaux devoirs et dates changées</span>
        <button class="switch" role="switch" aria-checked={prefs.news} aria-label="Nouveaux devoirs et dates changées" onclick={() => save({ news: !prefs.news })}></button>
      </div>
      <div class="setrow">
        <span class="lb">Nouvelles notes<span class="hint">Devoir noté ou bulletin</span></span>
        <button class="switch" role="switch" aria-checked={prefs.grades} aria-label="Nouvelles notes" onclick={() => save({ grades: !prefs.grades })}></button>
      </div>
      <div class="setrow">
        <span class="lb">Absences à justifier<span class="hint">Une alerte par nouvelle absence</span></span>
        <button class="switch" role="switch" aria-checked={prefs.absences} aria-label="Absences à justifier" onclick={() => save({ absences: !prefs.absences })}></button>
      </div>
      <div class="setrow">
        <span class="lb">Annonces des professeurs</span>
        <button class="switch" role="switch" aria-checked={prefs.ann} aria-label="Annonces des professeurs" onclick={() => save({ ann: !prefs.ann })}></button>
      </div>
      <div class="setrow">
        <span class="lb">Changements d'emploi du temps<span class="hint">Cours annulé, ajouté, déplacé ou salle changée. Vérifié à l'ouverture de l'appli</span></span>
        <button class="switch" role="switch" aria-checked={prefs.edt} aria-label="Changements d'emploi du temps" onclick={() => save({ edt: !prefs.edt })}></button>
      </div>
      <div class="setrow">
        <span class="lb">Messages sur l'appli<span class="hint">Pannes connues, informations importantes</span></span>
        <button class="switch" role="switch" aria-checked={prefs.msg} aria-label="Messages sur l'appli" onclick={() => save({ msg: !prefs.msg })}></button>
      </div>
    {/if}
  </div>

  <h3 class="setlabel">Synchronisation</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">Dernière synchro<span class="hint">{syncAgo(app.data?.sync, app.now)}</span></span>
      <button class="tbtn" disabled={app.data?.sync.running} onclick={startSync}>Actualiser</button>
    </div>
    {#if bg !== null}
      <div class="setgroup">
        <span class="lb">Appli fermée<span class="hint">{bg ? `Toutes les ${bg} h environ, si le réseau le permet` : 'Désactivée : données relues à l\'ouverture'}{app.data?.sync?.background ? ` · dernière à ${new Date(app.data.sync.background * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : ''}</span></span>
        <div class="seg wide" role="group" aria-label="Synchro appli fermée" style="--n:{BG.length}; --i:{Math.max(0, BG.findIndex(([h]) => h === bg))}">
          {#each BG as [h, label]}<button aria-pressed={bg === h} onclick={() => setBg(h)}>{label}</button>{/each}
        </div>
      </div>
    {/if}
  </div>

  <h3 class="setlabel">Compte</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">eCampus<span class="hint" class:on={app.data?.setup?.tokenSet && !expired} class:bad={expired}>{!app.data?.setup?.tokenSet ? 'Non connecté' : expired ? 'Session expirée : données gardées' : 'Connecté · jeton chiffré sur ce téléphone'}</span></span>
      <button class="tbtn" onclick={() => { onclose?.(); ui.token = true; }}>{app.data?.setup?.tokenSet && !expired ? 'Reconnecter' : 'Se connecter'}</button>
    </div>
    <div class="setrow">
      <span class="lb">Identifiants<span class="hint" class:on={creds?.stored && !creds.blocked} class:bad={creds?.blocked}>{!creds?.stored ? 'Non gardés : pas de notes ni de reconnexion automatique' : creds.blocked ? 'Mot de passe refusé : reconnecte-toi' : `Gardés, chiffrés · ${creds.user}`}</span></span>
      {#if creds?.stored}
        <button class="tbtn danger" onclick={() => (confirmForget = true)}>Oublier</button>
      {:else}
        <button class="tbtn" onclick={() => { onclose?.(); ui.keep = true; ui.token = true; }}>Activer</button>
      {/if}
    </div>
    {#if confirmForget}
      <div class="setgroup confirm">
        <span class="lb">Oublier tes identifiants ?<span class="hint">Ton mot de passe et tes notes sont effacés de ce téléphone. La connexion à eCampus reste, mais sans reconnexion automatique.</span></span>
        <div class="sheet-actions"><button class="btn" onclick={() => (confirmForget = false)}>Annuler</button><button class="btn danger" onclick={forget}>Oublier</button></div>
      </div>
    {/if}
    <div class="setrow">
      <span class="lb">Emploi du temps<span class="hint" class:on={app.data?.setup?.ical && !app.data?.setup?.icalError} class:bad={!!app.data?.setup?.icalError}>{app.data?.setup?.icalError ? `Erreur : ${app.data.setup.icalError}` : app.data?.setup?.ical ? `Lien enregistré · ${app.data.setup.icalEvents} séances` : 'Pas de lien : agenda sans cours'}</span></span>
      <button class="tbtn" onclick={() => { onclose?.(); ui.ical = true; }}>{app.data?.setup?.ical ? 'Modifier' : 'Ajouter'}</button>
    </div>
  </div>

  <h3 class="setlabel">Sur ce téléphone</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">Fichiers hors ligne<span class="hint">{files ? `${files.count} fichier${files.count > 1 ? 's' : ''} · ${bytes(files.bytes)}` : '…'}</span></span>
      <button class="tbtn danger" disabled={!files?.count} onclick={deleteAll}>Tout supprimer</button>
    </div>
    <div class="setrow">
      <span class="lb">Wi-Fi seulement<span class="hint">Sur données mobiles, l'appli demande avant de télécharger</span></span>
      <button class="switch" role="switch" aria-checked={files?.wifiOnly ?? true} aria-label="Télécharger en Wi-Fi seulement" disabled={!files} onclick={() => setWifi(!files.wifiOnly)}></button>
    </div>
    <div class="setrow">
      <span class="lb">Notes et tâches perso<span class="hint">Avec les noms de matières, dans un fichier à garder ou à reprendre</span></span>
      <span class="tbtns"><button class="tbtn" onclick={exportNotes}>Exporter</button><button class="tbtn" onclick={importNotes}>Importer</button></span>
    </div>
  </div>

  <h3 class="setlabel">Affichage</h3>
  <div class="group set">
    <ThemeRows />
  </div>

  <h3 class="setlabel">Appli</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">Mise à jour<span class="hint" class:on={update.info?.available} role="status">{update.error || (update.phase === 'checking' ? 'Recherche…' : update.phase === 'downloading' ? 'Téléchargement et vérification…' : update.info?.available ? `Version ${update.info.versionName} disponible · ${bytes(update.info.size)}` : update.info?.published === false ? 'Aucune version publiée pour le moment' : update.info ? 'Appli à jour' : 'Android demande confirmation avant d\'installer')}</span></span>
      {#if update.info?.available}
        <button class="btn pri sm" disabled={update.phase !== 'idle'} onclick={installUpdate}>Installer</button>
      {:else}
        <button class="tbtn" disabled={update.phase !== 'idle'} onclick={checkUpdate}>Rechercher</button>
      {/if}
    </div>
    {#if update.info?.available && update.info.notes}<p class="updnotes">{update.info.notes}</p>{/if}
    <ChannelRow value={update.channel} version={app.data?.version} disabled={update.phase !== 'idle'} onchange={setChannel} />
    <div class="setrow">
      <span class="lb">Nouveautés<span class="hint">Version {app.data?.version ?? ''}</span></span>
      <button class="tbtn" onclick={() => { onclose?.(); ui.whatsnew = true; }}>Voir</button>
    </div>
    <div class="setrow">
      <span class="lb">Code source<span class="hint">Libre et gratuit, par SphyserX</span></span>
      <GithubPill href="https://github.com/SphyserX/ecampus-open" name="Campuni sur GitHub" />
    </div>
  </div>

  {#if app.data?.setup?.tokenSet}
    <div class="group set out">
      {#if confirmOut}
        <div class="setgroup">
          <span class="lb">Tout effacer de ce téléphone ?<span class="hint">Le jeton et toutes les données de l'appli, notes et tâches perso comprises. Tes dépôts sur eCampus ne bougent pas.</span></span>
          <div class="sheet-actions"><button class="btn" onclick={() => (confirmOut = false)}>Annuler</button><button class="btn danger" onclick={logout}>Tout effacer</button></div>
        </div>
      {:else}
        <button class="setrow outbtn" onclick={() => (confirmOut = true)}>Se déconnecter</button>
      {/if}
    </div>
  {/if}
  <p class="version">Version {app.data?.version ?? ''} · construite le {build}</p>
</Sheet>
