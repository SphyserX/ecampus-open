<script>
  import Sheet from '../../../ui/Sheet.svelte';
  import ChannelRow from '../../../ui/ChannelRow.svelte';
  import GithubPill from '../../../ui/GithubPill.svelte';
  import { app, startSync, loadOverview } from './store.svelte.js';
  import { go } from '../../../ui/nav.svelte.js';
  import { push, togglePush } from './push.svelte.js';
  import ThemeRows from '../../../ui/ThemeRows.svelte';
  import { auth, logout } from './auth.svelte.js';
  import { importSummary } from '../../../ui/format.js';
  import { ui } from './store.svelte.js';

  let { open = false, onclose } = $props();
  const build = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(__BUILD__)).replace(':', 'h');

  // Réglages des rappels : fréquence pour les devoirs et pour les DS, nouveaux devoirs, annonces.
  let prefs = $state(null);
  async function loadPrefs() { try { const r = await fetch('/api/notif-prefs'); if (r.ok) prefs = await r.json(); } catch { /* hors ligne */ } }
  $effect(() => { if (open && !prefs) loadPrefs(); });
  async function save(patch) {
    const prev = prefs;
    prefs = { ...prefs, ...patch };
    try {
      const r = await fetch('/api/notif-prefs', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ assign: prefs.assign, exam: prefs.exam, news: prefs.news, grades: prefs.grades, absences: prefs.absences, ann: prefs.ann, msg: prefs.msg, edt: prefs.edt }) });
      if (!r.ok) throw new Error(String(r.status));
      prefs = await r.json();
    } catch { prefs = prev; }
  }
  const toggle = (key, tok) => save({ [key]: prefs[key].includes(tok) ? prefs[key].filter((x) => x !== tok) : [...prefs[key], tok] });
  const chip = (t) => t.replace(/d$/, ' j').replace(/h$/, ' h').replace(/m$/, ' min');

  // Recherche d'une nouvelle version à la demande ; l'installation se fait depuis le bandeau de l'accueil.
  const SEARCH = { off: 'Recherche désactivée sur cette installation (UPDATE_CHECK)', limited: 'GitHub limite les demandes : réessaie dans une heure', busy: 'Recherche déjà en cours', error: 'Recherche impossible : réessaie plus tard' };
  let searching = $state(false), searched = $state('');
  async function searchUpdate() {
    if (searching) return;
    searching = true; searched = '';
    try {
      const r = await fetch('/api/update/check', { method: 'POST' });
      const j = r.ok ? await r.json() : { result: 'error' };
      await loadOverview();
      searched = j.result === 'ok' ? (j.update ? '' : 'Appli à jour') : SEARCH[j.result] ?? SEARCH.error;
    } catch { searched = 'Serveur injoignable'; } finally { searching = false; }
  }
  // Canal de mise à jour : le serveur le garde et cherche aussitôt dans le nouveau canal.
  let picked = $state(null); // choix en cours d'enregistrement
  const channel = $derived(app.data?.updateChannel ?? null);
  async function pickChannel(value) {
    if (searching) return;
    searching = true; searched = ''; picked = value;
    try {
      const r = await fetch('/api/update/channel', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: value }) });
      const j = await r.json().catch(() => ({}));
      await loadOverview();
      searched = !r.ok ? (j.error ?? SEARCH.error) : j.result === 'ok' ? (j.update ? '' : 'Appli à jour') : SEARCH[j.result] ?? SEARCH.error;
    } catch { searched = 'Serveur injoignable'; } finally { searching = false; picked = null; }
  }
  function showUpdate() {
    try { localStorage.removeItem('update-dismissed'); } catch { /* stockage refusé */ }
    dispatchEvent(new Event('update-show'));
    onclose?.(); go('#/', { replace: true });
  }

  // Notes perso, tâches et noms de matières : fichier téléchargé, puis relu (la version la plus récente l'emporte).
  let picker = $state();
  let notesInfo = $state('');
  async function exportNotes() {
    try {
      const r = await fetch('/api/notes/export');
      if (!r.ok) throw new Error(String(r.status));
      const data = await r.json();
      const n = data.notes.length, m = data.aliases.length, t = data.tasks?.length ?? 0;
      if (!n && !m && !t) { notesInfo = 'Aucune note ni tâche à exporter'; return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `notes-ecampus-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      notesInfo = `Fichier téléchargé : ${n} note${n > 1 ? 's' : ''}${t ? `, ${t} tâche${t > 1 ? 's' : ''}` : ''}${m ? `, ${m} matière${m > 1 ? 's' : ''} renommée${m > 1 ? 's' : ''}` : ''}`;
    } catch { notesInfo = 'Export impossible : réessaie'; }
  }
  async function importNotes() {
    const file = picker.files[0];
    picker.value = ''; // le même fichier peut être rechoisi
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { notesInfo = 'Fichier trop gros pour un export de notes'; return; }
    notesInfo = 'Import…';
    try {
      const r = await fetch('/api/notes/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: await file.text() });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { notesInfo = j.error ?? 'Import impossible'; return; }
      notesInfo = importSummary(j);
      ui.rev++; loadOverview();
    } catch { notesInfo = 'Import impossible : serveur injoignable'; }
  }

  const refused = $derived(/token/i.test(app.data?.sync?.error ?? ''));
  const last = $derived.by(() => {
    const s = app.data?.sync;
    if (!s) return '';
    if (s.running) return 'Synchronisation en cours…';
    if (s.error) return `En échec : ${s.error}`;
    if (!s.finished) return 'Jamais synchronisé';
    const m = Math.round((app.now - s.finished) / 60);
    return m < 1 ? "À l'instant" : m < 60 ? `Il y a ${m} min` : `Il y a ${Math.round(m / 60)} h`;
  });
</script>

<Sheet {open} {onclose} title="Réglages" wide>
  <h3 class="setlabel">Rappels</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">Notifications<span class="hint" class:on={push.subscribed}>{push.supported ? (push.subscribed ? 'Activées sur cet appareil' : push.denied ? 'Bloquées : à autoriser dans les réglages Android' : 'Désactivées : touche pour activer') : push.reason}</span></span>
      <button class="switch" role="switch" aria-checked={push.subscribed} aria-label="Notifications" disabled={!push.supported || push.busy} onclick={togglePush}></button>
    </div>
    {#if push.message}<p class="banner info flush" role="status">{push.message}</p>{/if}
    {#if prefs}
      <div class="setgroup">
        <span class="lb">Rappels des devoirs<span class="hint">Avant l'échéance, tant que le devoir n'est pas rendu</span></span>
        <div class="chips" role="group" aria-label="Rappels des devoirs">
          {#each prefs.presets.assign as t}<button aria-pressed={prefs.assign.includes(t)} onclick={() => toggle('assign', t)}>{chip(t)}</button>{/each}
        </div>
      </div>
      <div class="setgroup">
        <span class="lb">Rappels des DS et soutenances<span class="hint">Avant le début de l'épreuve</span></span>
        <div class="chips" role="group" aria-label="Rappels des DS et soutenances">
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
        <span class="lb">Changements d'emploi du temps<span class="hint">Cours annulé, ajouté, déplacé ou salle changée</span></span>
        <button class="switch" role="switch" aria-checked={prefs.edt} aria-label="Changements d'emploi du temps" onclick={() => save({ edt: !prefs.edt })}></button>
      </div>
      <div class="setrow">
        <span class="lb">Messages de l'appli<span class="hint">Nouveautés et questions de l'auteur du projet</span></span>
        <button class="switch" role="switch" aria-checked={prefs.msg} aria-label="Messages de l'appli" onclick={() => save({ msg: !prefs.msg })}></button>
      </div>
    {/if}
  </div>

  <h3 class="setlabel">Synchronisation</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">Synchronisation<span class="hint">{last}</span></span>
      <button class="tbtn" disabled={app.data?.sync.running} onclick={startSync}>Actualiser</button>
    </div>
  </div>

  <h3 class="setlabel">Compte</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">Token eCampus<span class="hint" class:on={app.data?.setup?.tokenSet && !refused} class:bad={refused}>{app.data?.setup?.tokenSet ? (refused ? 'Expiré ou refusé' : 'Enregistré sur le serveur') : 'Pas encore saisi'}</span></span>
      <button class="tbtn" onclick={() => { onclose?.(); ui.token = true; }}>{app.data?.setup?.tokenSet ? 'Remplacer' : 'Saisir'}</button>
    </div>
    <div class="setrow">
      <span class="lb">Renouvellement du token<span class="hint" class:on={app.data?.setup?.renew?.on}>{app.data?.setup?.renew?.on ? (app.data.setup.renew.error ? `Actif · dernier échec : ${app.data.setup.renew.error}` : 'Actif · identifiants gardés chiffrés') : app.data?.setup?.renew?.error ? `Désactivé : ${app.data.setup.renew.error}` : 'Désactivé (facultatif)'}</span></span>
      <button class="tbtn" onclick={() => { onclose?.(); ui.renew = true; }}>{app.data?.setup?.renew?.on ? 'Gérer' : 'Activer'}</button>
    </div>
    <div class="setrow">
      <span class="lb">Emploi du temps<span class="hint" class:on={app.data?.setup?.ical && !app.data?.setup?.icalError} class:bad={!!app.data?.setup?.icalError}>{app.data?.setup?.icalError ? `Erreur : ${app.data.setup.icalError}` : app.data?.setup?.ical ? `Lien enregistré · ${app.data.setup.icalEvents} séances` : 'Pas de lien : agenda sans cours'}</span></span>
      <button class="tbtn" onclick={() => { onclose?.(); ui.ical = true; }}>{app.data?.setup?.ical ? 'Modifier' : 'Ajouter'}</button>
    </div>
    <div class="setrow">
      <span class="lb">Notes<span class="hint" class:on={app.data?.setup?.scodoc}>{app.data?.setup?.scodoc ? 'Bulletin activé' : 'Désactivées (facultatif)'}</span></span>
      <button class="tbtn" onclick={() => { onclose?.(); ui.notes = true; }}>{app.data?.setup?.scodoc ? 'Gérer' : 'Activer'}</button>
    </div>
    <div class="setrow">
      <span class="lb">Notes et tâches perso<span class="hint" role="status">{notesInfo || 'Avec les noms de matières, dans un fichier à garder ou à reprendre'}</span></span>
      <span class="tbtns"><button class="tbtn" onclick={exportNotes}>Exporter</button><button class="tbtn" onclick={() => picker.click()}>Importer</button></span>
      <input bind:this={picker} type="file" accept=".json,application/json" onchange={importNotes} hidden />
    </div>
  </div>

  <h3 class="setlabel">Affichage</h3>
  <div class="group set">
    <ThemeRows />
  </div>

  <h3 class="setlabel">Appli</h3>
  <div class="group set">
    <div class="setrow">
      <span class="lb">Mise à jour<span class="hint" class:on={app.data?.update} role="status">{searching ? 'Recherche…' : searched || (app.data?.update ? `Version ${app.data.update.latest} disponible` : 'Vérifiée une fois par jour')}</span></span>
      {#if app.data?.update && !searching}
        <button class="btn pri sm" onclick={showUpdate}>Voir</button>
      {:else}
        <button class="tbtn" disabled={searching} onclick={searchUpdate}>Rechercher</button>
      {/if}
    </div>
    {#if channel?.available}<ChannelRow value={picked ?? channel.value} version={app.data?.version} disabled={searching} onchange={pickChannel} />{/if}
    {#if app.data?.selfUpdate?.available}
      <div class="setrow">
        <span class="lb">Mise à jour en un clic<span class="hint" class:on={app.data.selfUpdate.configured}>{app.data.selfUpdate.configured ? `Activée · Worker ${app.data.selfUpdate.script}` : 'Désactivée : token Cloudflare à donner une fois'}</span></span>
        <button class="tbtn" onclick={() => { onclose?.(); ui.selfupdate = true; }}>{app.data.selfUpdate.configured ? 'Gérer' : 'Activer'}</button>
      </div>
    {/if}
    <div class="setrow">
      <span class="lb">Notes de version<span class="hint">Nouveautés de la version installée</span></span>
      <button class="tbtn" onclick={() => { onclose?.(); ui.whatsnew = true; }}>Voir</button>
    </div>
    <div class="setrow">
      <span class="lb">Code source<span class="hint">Libre et gratuit, par SphyserX</span></span>
      <GithubPill href="https://github.com/SphyserX/ecampus-open" name="Campuni sur GitHub" />
    </div>
  </div>

  {#if auth.required}
    <div class="group set out">
      <div class="setrow">
        <span class="lb">Session<span class="hint">Efface aussi les copies locales</span></span>
        <button class="tbtn danger" onclick={logout}>Se déconnecter</button>
      </div>
    </div>
  {/if}
  <p class="version">{app.data?.version ? `Version ${app.data.version} · construite` : 'Construite'} le {build}{app.data?.update ? ` · la ${app.data.update.latest} est disponible` : ''}</p>
</Sheet>
