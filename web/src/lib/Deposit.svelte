<script>
  import Icon from '../../../ui/Icon.svelte';
  import Sheet from '../../../ui/Sheet.svelte';
  import FileIcon from '../../../ui/FileIcon.svelte';
  import { bytes } from '../../../ui/format.js';
  import { withdrawLabel, withdrawNotes, withdrawDone } from '../../../ui/retrait.js';

  import { allowedExtensions, typeAllowed, uploadName } from '../../../core/moodlefile.mjs';

  let { d, onsaved, bar = $bindable(false) } = $props();

  let removed = $state({});
  let added = $state([]);
  let confirming = $state(false);
  let sending = $state(false);
  let progress = $state(0);
  let result = $state(null);
  let error = $state('');
  let over = $state(false);
  let accept = $state(false);
  let finalizing = $state(false);
  let fileInput = $state();
  // Confirmation d'un retrait : ce qu'eCampus contient, relu juste avant ({ server, keepsText, graded, problems }).
  let check = $state(null);
  let checking = $state(false);
  let okbox = $state();

  const current = $derived(d.submission.files);
  // Fermé seulement si eCampus l'a dit ; état encore inconnu : on prépare, eCampus est relu avant l'envoi.
  const locked = $derived(d.submission.canEdit === false);
  const kept = $derived(current.filter((f) => !removed[f.name]));
  const gone = $derived(current.filter((f) => removed[f.name]));
  // Noms tels qu'eCampus les enregistrera (il retire apostrophes, deux-points…).
  const final = $derived([...kept.map((f) => f.name), ...added.map((f) => uploadName(f.name))]);
  const changed = $derived(added.length > 0 || gone.length > 0);
  // Plus aucun fichier : tout le dépôt est retiré d'eCampus, avec sa propre confirmation.
  const withdraw = $derived(gone.length > 0 && final.length === 0);
  const keepsText = $derived(!!d.submission.text);
  $effect(() => { bar = changed && !problems.length; });
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
  // « Type : .tgz · 20 fichiers max · 100 Mo chacun »
  const limits = $derived.by(() => {
    const types = (d.rules.fileTypes ?? '').split(/[\s,;]+/).filter(Boolean);
    return [types.length ? `${types.length > 1 ? 'Types' : 'Type'} : ${types.join(', ')}` : '', d.rules.maxFiles ? `${plural(d.rules.maxFiles, 'fichier')} max` : '', d.rules.maxBytes ? `${bytes(d.rules.maxBytes)} chacun` : ''].filter(Boolean).join(' · ');
  });

  const problems = $derived.by(() => {
    const p = [];
    const lower = final.map((n) => n.toLowerCase());
    if (new Set(lower).size !== lower.length) p.push('Deux fichiers portent le même nom.');
    if (d.rules.maxFiles && final.length > d.rules.maxFiles) p.push(`${d.rules.maxFiles} fichier(s) maximum, il y en aurait ${final.length}.`);
    for (const f of added) {
      if (d.rules.maxBytes && f.size > d.rules.maxBytes) p.push(`« ${f.name} » dépasse ${bytes(d.rules.maxBytes)}.`);
      if (!typeAllowed(uploadName(f.name), d.rules.fileTypes)) p.push(`« ${f.name} » : type refusé, attendu ${d.rules.fileTypes}.`);
    }
    return p;
  });

  function addFiles(list) {
    result = null; error = '';
    for (const f of list) if (!added.some((a) => a.name === f.name && a.size === f.size)) added.push(f);
  }
  const ondrop = (e) => { e.preventDefault(); over = false; if (!locked) addFiles(e.dataTransfer.files); };
  const onpick = (e) => { addFiles(e.target.files); e.target.value = ''; };

  // Retrait : eCampus est relu avant la confirmation, pour annoncer ce qui va vraiment se passer.
  async function ask() {
    if (!withdraw) { confirming = true; return; }
    if (checking) return;
    checking = true; error = '';
    const r = await fetch(`/api/assignments/${d.id}/withdraw/check`, { method: 'POST' }).catch(() => null);
    const body = await r?.json().catch(() => null);
    checking = false;
    if (!r?.ok || !body?.server) { error = body?.error || 'eCampus n’a pas pu être relu : rien n’a été retiré, réessaie.'; return; }
    if (JSON.stringify([...body.server].sort()) !== JSON.stringify(current.map((f) => f.name).sort())) {
      error = 'Le dépôt a changé sur eCampus : revois la liste avant de recommencer.'; removed = {}; onsaved(); return;
    }
    if (withdraw) { check = body; confirming = true; }
  }

  function send() {
    sending = true; progress = 0; error = '';
    const form = new FormData();
    form.set('keep', JSON.stringify(kept.map((f) => f.name)));
    form.set('base', JSON.stringify(current.map((f) => f.name)));
    if (withdraw) form.set('withdraw', check.keepsText ? 'fichiers' : 'tout');
    for (const f of added) form.append('file', f, f.name);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/assignments/${d.id}/deposit`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) progress = Math.round((e.loaded / e.total) * 100); };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* réponse non JSON */ }
      sending = false;
      if (xhr.status === 200) {
        navigator.vibrate?.(12);
        result = body; confirming = false; added = []; removed = {};
        onsaved();
      } else {
        error = body.error || `Erreur ${xhr.status}`; confirming = false; // rien n'est perdu : la sélection reste affichée
      }
    };
    xhr.onerror = () => { sending = false; confirming = false; error = withdraw ? 'Connexion perdue pendant le retrait : recharge le devoir pour voir où il en est.' : 'Connexion perdue pendant l’envoi. Ta sélection est conservée, réessaie.'; };
    xhr.send(form);
  }

  async function finalize() {
    finalizing = true; error = '';
    const r = await fetch(`/api/assignments/${d.id}/finalize`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ acceptStatement: accept }) }).catch(() => null);
    const body = await r?.json().catch(() => ({}));
    finalizing = false;
    if (r?.ok) onsaved(); else error = body?.error || 'Soumission impossible.';
  }

  const previewable = (name) => /\.(pdf|png|jpe?g|gif|webp|svg)$/i.test(name);
</script>

<div class="deposit">
  {#each current as f (f.name)}
    <div class="file" class:rm={removed[f.name]}>
      <FileIcon name={f.name} url={f.url} />
      <span class="nm">{f.name}<small>{bytes(f.size)}</small></span>
      <span class="acts">
      {#if !removed[f.name] && previewable(f.name)}<a class="mini" href={f.url} target="_blank" rel="noopener">Aperçu</a>{/if}
      {#if !removed[f.name]}<a class="mini" href={`${f.url}&download=1`}>Télécharger</a>{/if}
      {#if !locked}<button class="mini" onclick={() => { removed[f.name] = !removed[f.name]; result = null; }} aria-label={removed[f.name] ? `Garder ${f.name}` : `Retirer ${f.name}`}>{removed[f.name] ? 'Annuler' : 'Retirer'}</button>{/if}
      </span>
    </div>
  {/each}
  {#each added as f (f.name + f.size)}
    <div class="file new">
      <FileIcon name={f.name} />
      <span class="nm">{f.name}<small>{bytes(f.size)} · à déposer</small></span>
      <button class="mini" onclick={() => (added = added.filter((x) => x !== f))} aria-label={`Retirer ${f.name}`}>Retirer</button>
    </div>
  {/each}
  {#if !current.length && !added.length}<p class="hint-p">Rien n'est déposé pour l'instant.</p>{/if}

  {#if locked}
    <p class="rules">Le dépôt est fermé : tu ne peux plus le modifier depuis ici.</p>
  {:else}
    <button
      class="picker" class:over onclick={() => fileInput.click()}
      ondragover={(e) => { e.preventDefault(); over = true; }} ondragleave={() => (over = false)} {ondrop}
    >
      <Icon name="plus" />
      <span class="touch">Ajouter des fichiers</span><span class="mouse">Glisse tes fichiers ici ou clique pour choisir</span>
    </button>
    <input bind:this={fileInput} type="file" multiple hidden onchange={onpick} accept={allowedExtensions(d.rules.fileTypes)?.join(',') || undefined} />
    <p class="rules">
      {d.direct ? "Dépôt direct : enregistré, il compte comme rendu et reste modifiable jusqu'à l'échéance." : 'Dépôt en deux temps : brouillon, puis soumission.'}
      {#if limits}<br />{limits}{/if}
    </p>
  {/if}

  {#each problems as p}<p class="problem" role="alert">{p}</p>{/each}
  {#if error}<p class="problem" role="alert">{error}</p>{/if}

  {#if result}
    <div class="okbox" role="status" tabindex="-1" bind:this={okbox}>
      {#if result.verified === false}<b class="bad">À vérifier :</b> {result.expected.length ? 'les fichiers sont envoyés' : 'le retrait est demandé'}, mais eCampus n'a pas pu être relu. Synchronise, puis regarde ce devoir.
      {:else if result.ok && !result.expected.length}<b>{withdrawDone(result.keepsText)}</b>
      {:else if result.ok}<b>eCampus a bien reçu ton dépôt</b> ({result.actual.length} fichier{result.actual.length > 1 ? 's' : ''}) : {result.actual.map((f) => `${f.name} (${bytes(f.size)})`).join(', ')}.
      {:else}<b class="bad">Attention :</b> eCampus ne contient pas exactement ce qui était prévu. Attendu : {result.expected.join(', ') || 'aucun fichier'}. Reçu : {result.actual.map((f) => f.name).join(', ') || 'aucun fichier'}. Réessaie, ou termine sur eCampus.{/if}
    </div>
  {/if}

  {#if !d.direct && d.submission.status === 'draft'}
    <div class="panel spaced">
      <b>Soumettre pour évaluation</b>
      <span class="muted">Une fois soumis, le dépôt peut devenir définitif. Vérifie bien tes fichiers.</span>
      {#if d.requiresStatement}<label class="file check"><input type="checkbox" bind:checked={accept} /><span class="nm">J'atteste que ce travail est le mien (déclaration d'originalité d'eCampus).</span></label>{/if}
      <button class="btn pri block" disabled={finalizing || (d.requiresStatement && !accept)} onclick={finalize}>Soumettre pour évaluation</button>
    </div>
  {/if}

  {#if changed && !problems.length}
    <div class="actionbar">
      <div class="info"><b>{added.length ? plural(added.length, 'fichier') + ' à déposer' : plural(gone.length, 'fichier') + ' à retirer'}</b>{[added.length && gone.length ? plural(gone.length, 'retiré') : '', kept.length ? plural(kept.length, 'gardé') : '', `${final.length || 'aucun fichier'} sur eCampus ensuite`].filter(Boolean).join(' · ')}</div>
      <button class="btn {withdraw ? 'danger' : 'pri'}" aria-busy={checking} onclick={ask}>{checking ? 'Vérification…' : withdraw ? withdrawLabel(keepsText) : d.direct ? 'Déposer' : 'Brouillon'}</button>
    </div>
  {/if}
</div>

<!-- Le bouton touché disparaît avec le résultat : le focus va au message, lu par le lecteur d'écran. -->
<Sheet open={confirming} title={withdraw ? `${withdrawLabel(check?.keepsText)}\u00a0?` : d.direct ? 'Confirmer le dépôt' : 'Enregistrer le brouillon'} onclosed={() => okbox?.focus()} onclose={() => { if (!sending) confirming = false; }}>
  <ul>
    {#each kept as f}<li>Gardé : {f.name}</li>{/each}
    {#each added as f}<li class="add">Ajouté : {f.name} ({bytes(f.size)})</li>{/each}
    {#each gone as f}<li class="del">Retiré : {f.name}</li>{/each}
  </ul>
  {#each withdraw ? check?.problems ?? [] : [] as p}<p class="problem" role="alert">{p}</p>{/each}
  {#if !(withdraw && check?.problems.length)}<p>{withdraw ? withdrawNotes({ keepsText: check?.keepsText, graded: check?.graded, draft: !d.direct, duedate: d.duedate }) : d.direct ? "Ce devoir se dépose directement : dès l'enregistrement il compte comme rendu et ton professeur le voit. Tu pourras le remplacer jusqu'à l'échéance." : "Ce n'est qu'un brouillon : rien n'est rendu tant que tu n'as pas soumis."}</p>{/if}
  {#if sending && withdraw}
    <div class="progress indet" role="progressbar" aria-label="Retrait en cours"><div></div><span>Retrait sur eCampus…</span></div>
  {:else if sending}
    <div class="progress" role="progressbar" aria-valuenow={progress} aria-valuemin="0" aria-valuemax="100"><div style="width:{progress}%"></div><span>{progress < 100 ? `Envoi… ${progress} %` : 'Enregistrement sur eCampus…'}</span></div>
  {:else}
    <div class="sheet-actions"><button class="btn" onclick={() => (confirming = false)}>Annuler</button><button class="btn {withdraw ? 'danger' : 'pri'}" disabled={withdraw && !!check?.problems.length} onclick={send}>{withdraw ? 'Retirer' : d.direct ? 'Confirmer le dépôt' : 'Enregistrer'}</button></div>
  {/if}
</Sheet>
