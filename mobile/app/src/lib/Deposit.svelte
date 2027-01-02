<script>
  // Dépôt d'un devoir. Tout se prépare sur le téléphone (possible hors ligne) : fichiers d'eCampus à garder, fichiers à
  // ajouter (copiés dans l'appli). Rien ne part sans « Envoyer » puis confirmation ; l'appli relit eCampus juste avant,
  // et redemande si le dépôt y a changé. Après l'envoi, elle vérifie ce qu'eCampus contient vraiment.
  import Icon from '../../../../ui/Icon.svelte';
  import Sheet from '../../../../ui/Sheet.svelte';
  import FileIcon from '../../../../ui/FileIcon.svelte';
  import { bytes, offLabel } from '../../../../ui/format.js';
  import { withdrawLabel, withdrawNotes, withdrawDone } from '../../../../ui/retrait.js';
  import { toast } from './toast.js';
  import { pickFiles } from '../../../platform/capacitor.mjs';
  import { depositNotes } from './deposit-notes.js';

  let { d, onsaved, bar = $bindable(false) } = $props();

  let dep = $state(null);
  let busy = $state(false);
  let error = $state('');
  let check = $state(null);
  let confirming = $state(false);
  let result = $state(null);
  let accept = $state(false);
  let okbox = $state();

  const api = (path, method = 'GET', body) => fetch(`/api/assignments/${d.id}/deposit${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    .then(async (r) => ({ ok: r.ok, status: r.status, ...(await r.json().catch(() => ({}))) }));
  async function load() { const r = await api(''); if (r.ok) dep = r; }
  $effect(() => { d.id; load(); });

  const pending = $derived(dep?.pending ?? null);
  const server = $derived(dep?.server ?? d.submission.files);
  const keep = $derived(pending ? pending.keep : server.map((f) => f.name));
  // Fermé seulement si eCampus l'a dit ; état encore inconnu : on prépare, eCampus est relu avant l'envoi.
  const locked = $derived(d.submission.canEdit === false);
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
  const limits = $derived.by(() => {
    const types = (d.rules.fileTypes ?? '').split(/[\s,;]+/).filter(Boolean);
    return [types.length ? `${types.length > 1 ? 'Types' : 'Type'} : ${types.join(', ')}` : '', d.rules.maxFiles ? `${plural(d.rules.maxFiles, 'fichier')} max` : '', d.rules.maxBytes ? `${bytes(d.rules.maxBytes)} chacun` : ''].filter(Boolean).join(' · ');
  });
  const stateText = $derived.by(() => {
    if (!pending) return '';
    if (pending.state === 'interrompu') return withdraw ? "Le retrait a été interrompu. Touche « Vérifier » pour savoir si eCampus a supprimé tes fichiers." : "L'envoi a été interrompu (appli fermée ?). Vérifie sur eCampus avant de renvoyer.";
    if (pending.changed) return "Le dépôt a changé sur eCampus depuis ta préparation : revois la liste avant d'envoyer.";
    return pending.error ?? '';
  });
  // Fichiers sur eCampus après l'envoi : ceux gardés, plus ceux ajoutés.
  const finalNames = $derived([...server.filter((f) => keep.includes(f.name)).map((f) => f.name), ...(pending?.files ?? []).map((f) => f.name)]);
  // Plus aucun fichier : tout le dépôt est retiré d'eCampus, avec sa propre confirmation.
  const withdraw = $derived(!!pending && !finalNames.length && (server.length > 0 || pending.state === 'interrompu'));
  const keepsText = $derived(!!d.submission.text);

  async function run(fn) {
    busy = true; error = '';
    try { await fn(); } catch (e) { error = e.message || 'Opération impossible.'; } finally { busy = false; }
  }
  const add = () => run(async () => {
    let files;
    try { files = await pickFiles(d.id); } catch (e) {
      if (e.code === 'cancelled') return;
      throw new Error(e.code === 'noapp' ? e.message : 'Copie du fichier impossible.');
    }
    const r = await api('/files', 'POST', { files });
    if (!r.ok) throw new Error(r.error);
    dep = r; result = null; onsaved();
    const notes = depositNotes(r);
    if (notes.length) toast(notes.join(' '), { ms: 4000 + 2000 * notes.length });
  });
  const removeAdded = (f) => run(async () => { const r = await api(`/files/${f.id}`, 'DELETE'); if (r.ok) dep = r; onsaved(); });
  const toggleKeep = (name) => run(async () => {
    const next = keep.includes(name) ? keep.filter((n) => n !== name) : [...keep, name];
    const r = await api('', 'PUT', { keep: next });
    if (!r.ok) throw new Error(r.error);
    dep = r; result = null; onsaved();
  });
  const cancelPrep = () => run(async () => { const r = await api('', 'DELETE'); if (r.ok) dep = r; check = null; onsaved(); toast("Préparation annulée : rien n'a été envoyé."); });

  // Avant d'envoyer : relecture d'eCampus (réseau nécessaire), puis récapitulatif à confirmer.
  const prepareSend = () => run(async () => {
    const r = await api('/check', 'POST');
    if (!r.ok) throw new Error(r.error);
    check = r; confirming = true;
  });
  const send = () => run(async () => {
    const r = await api('/send', 'POST', { seen: check.server.map((f) => f.name), withdraw: check.withdraw, keepsText: check.keepsText });
    if (r.status === 409 && r.check) { check = r.check; await load(); throw new Error(r.error); }
    // Une réponse avec « actual » est un résultat, même quand il diffère de ce qui était prévu.
    if (!r.actual) { confirming = false; await load(); throw new Error(r.error); }
    confirming = false; result = r; navigator.vibrate?.(12); await load(); onsaved();
  });
  const resume = () => run(async () => {
    const r = await api('/resume', 'POST');
    if (r.status >= 400) throw new Error(r.error ?? 'Vérification impossible (réseau ?).');
    result = null; await load(); onsaved();
    toast(r.ok && !r.expected.length ? withdrawDone(keepsText) : r.ok ? 'eCampus contient bien ton dépôt.' : r.expected.length ? "Rien d'enregistré sur eCampus : tu peux renvoyer." : 'Tes fichiers sont toujours sur eCampus.');
  });
  const finalize = () => run(async () => {
    const res = await fetch(`/api/assignments/${d.id}/finalize`, { method: 'POST', body: JSON.stringify({ acceptStatement: accept }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? 'Soumission impossible.');
    onsaved();
  });
</script>

<div class="deposit">
  {#if pending}
    <div class="notsent" role="status">
      {#if withdraw}
        <b>PAS ENCORE RETIRÉ</b>
        <span>Tes fichiers sont toujours sur eCampus. Touche «&nbsp;{withdrawLabel(keepsText)}&nbsp;» pour les supprimer.</span>
      {:else}
        <b>PAS ENCORE RENDU</b>
        <span>Dépôt préparé sur ce téléphone, pas envoyé à eCampus. {plural(finalNames.length, 'fichier')} prévu{finalNames.length > 1 ? 's' : ''}.</span>
      {/if}
      {#if stateText}<span class="why">{stateText}</span>{/if}
    </div>
  {/if}

  {#each server as f (f.name)}
    <div class="file" class:rm={!keep.includes(f.name)}>
      {#if f.url}<a class="filelink" href={f.url} target="_blank" rel="noopener"><FileIcon name={f.name} url={f.local} /></a>{:else}<FileIcon name={f.name} />{/if}
      <span class="nm">{f.name}<small>{bytes(f.size)} · {keep.includes(f.name) ? 'sur eCampus' : 'sera retiré'}{#if f.offline} · {offLabel(f)}{/if}</small></span>
      {#if !locked}<button class="mini" disabled={busy} onclick={() => toggleKeep(f.name)} aria-label={keep.includes(f.name) ? `Retirer ${f.name}` : `Garder ${f.name}`}>{keep.includes(f.name) ? 'Retirer' : 'Garder'}</button>{/if}
    </div>
  {/each}
  {#each pending?.files ?? [] as f (f.id)}
    <div class="file new">
      <FileIcon name={f.name} />
      <span class="nm">{f.name}<small>{bytes(f.size)} · sur le téléphone, à envoyer</small></span>
      <button class="mini" disabled={busy} onclick={() => removeAdded(f)} aria-label={`Retirer ${f.name}`}>Retirer</button>
    </div>
  {/each}
  {#if !server.length && !pending?.files.length}<p class="hint-p">Rien n'est déposé pour l'instant.</p>{/if}

  {#if locked}
    <p class="rules">Le dépôt est fermé sur eCampus : il ne peut plus être modifié.</p>
  {:else}
    <button class="picker" disabled={busy} onclick={add}><Icon name="plus" /><span>Ajouter des fichiers</span></button>
    <p class="rules">
      {d.direct ? "Dépôt direct : une fois envoyé, il compte comme rendu et reste modifiable jusqu'à l'échéance." : 'Dépôt en deux temps : brouillon, puis soumission.'}
      {#if limits}<br />{limits}{/if}
      <br />Tu peux préparer ton dépôt sans réseau : il partira seulement quand tu toucheras « Envoyer ».
    </p>
  {/if}

  {#if error}<p class="problem" role="alert">{error}</p>{/if}

  {#if result}
    <div class="okbox" role="status" tabindex="-1" bind:this={okbox}>
      {#if result.verified === false}<b class="bad">À vérifier :</b> {result.expected.length ? 'les fichiers sont envoyés' : 'le retrait est demandé'}, mais eCampus n'a pas pu être relu. Touche « Vérifier » quand le réseau sera revenu.
      {:else if result.ok && !result.expected.length}<b>{withdrawDone(result.keepsText)}</b>
      {:else if result.ok}<b>eCampus a bien reçu ton dépôt</b> ({plural(result.actual.length, 'fichier')}) : {result.actual.map((f) => `${f.name} (${bytes(f.size)})`).join(', ')}.
      {:else}<b class="bad">Attention :</b> eCampus ne contient pas exactement ce qui était prévu. Attendu : {result.expected.join(', ') || 'aucun fichier'}. Reçu : {result.actual.map((f) => f.name).join(', ') || 'aucun fichier'}. Ton dépôt préparé est conservé.{/if}
    </div>
  {/if}

  {#if !d.direct && d.submission.status === 'draft' && !pending}
    <div class="panel spaced">
      <b>Soumettre pour évaluation</b>
      <span class="muted">Une fois soumis, le dépôt peut devenir définitif. Vérifie bien tes fichiers.</span>
      {#if d.requiresStatement}<label class="file check"><input type="checkbox" bind:checked={accept} /><span class="nm">J'atteste que ce travail est le mien (déclaration d'originalité d'eCampus).</span></label>{/if}
      <button class="btn pri block" disabled={busy || (d.requiresStatement && !accept)} onclick={finalize}>Soumettre pour évaluation</button>
    </div>
  {/if}

  {#if pending && !locked}
    <div class="actionbar">
      {#if pending.state === 'interrompu'}
        <div class="info"><b>{withdraw ? 'Retrait interrompu' : 'Envoi interrompu'}</b>Relis eCampus pour savoir où il en est</div>
        <button class="btn pri" disabled={busy} onclick={resume}>Vérifier</button>
      {:else}
        <div class="info"><b>{withdraw ? `${plural(server.length, 'fichier')} à retirer` : finalNames.length ? `${plural(finalNames.length, 'fichier')} sur eCampus après l'envoi` : 'Ajoute au moins un fichier'}</b><button class="linkbtn" disabled={busy} onclick={cancelPrep}>Annuler la préparation</button></div>
        <button class="btn {withdraw ? 'danger' : 'pri'}" disabled={busy || (!finalNames.length && !withdraw)} onclick={prepareSend}>{busy ? 'Vérification…' : withdraw ? withdrawLabel(keepsText) : d.direct ? 'Envoyer' : 'Envoyer en brouillon'}</button>
      {/if}
    </div>
  {/if}
</div>

<!-- Le bouton touché disparaît avec le résultat : le focus va au message, lu par le lecteur d'écran. -->
<Sheet open={confirming} title={check?.withdraw ? `${withdrawLabel(check.keepsText)}\u00a0?` : d.direct ? 'Confirmer le dépôt' : 'Enregistrer le brouillon'} onclosed={() => okbox?.focus()} onclose={() => { if (!busy) confirming = false; }}>
  {#if check}
    {#if check.conflict}<p class="problem">Le dépôt a changé sur eCampus depuis ta préparation. Voici ce qu'il contient maintenant : vérifie avant de confirmer.</p>{/if}
    <p>Sur eCampus maintenant : {check.server.map((f) => f.name).join(', ') || 'aucun fichier'}.</p>
    <ul>
      {#each check.server as f}<li class:del={check.removed.includes(f.name)}>{check.removed.includes(f.name) ? 'Retiré' : check.added.includes(f.name) ? 'Gardé (apparu sur eCampus depuis ta préparation)' : 'Gardé'} : {f.name}</li>{/each}
      {#each pending?.files ?? [] as f}<li class="add">Ajouté : {f.name} ({bytes(f.size)})</li>{/each}
    </ul>
    {#each check.problems as p}<p class="problem" role="alert">{p}</p>{/each}
    {#if check.missingKeep.length}<p class="problem">Plus sur eCampus : {check.missingKeep.join(', ')}. Retire-les de la liste à garder.</p>{/if}
    {#if !(check.withdraw && check.problems.length)}<p>{check.withdraw ? withdrawNotes({ keepsText: check.keepsText, graded: check.graded, draft: !d.direct, duedate: d.duedate }) : d.direct ? "Dès l'envoi, ton dépôt compte comme rendu et ton professeur le voit. Tu pourras le remplacer jusqu'à l'échéance." : "Ce n'est qu'un brouillon : rien n'est rendu tant que tu n'as pas soumis."}</p>{/if}
    {#if busy}
      <div class="progress indet" role="progressbar" aria-label={check.withdraw ? 'Retrait en cours' : 'Envoi en cours'}><div></div><span>{check.withdraw ? 'Retrait' : 'Envoi'} puis vérification sur eCampus…</span></div>
    {:else}
      <div class="sheet-actions"><button class="btn" onclick={() => (confirming = false)}>Annuler</button><button class="btn {check.withdraw ? 'danger' : 'pri'}" disabled={check.problems.length > 0 || check.missingKeep.length > 0 || check.locked} onclick={send}>{check.withdraw ? 'Retirer' : d.direct ? 'Confirmer le dépôt' : 'Enregistrer'}</button></div>
    {/if}
  {/if}
</Sheet>
