<script>
  // Notes : bulletin ScoDoc (moyennes d'UE, ressources et SAÉ, détail des évaluations).
  import Icon from './Icon.svelte';
  import { ui } from './store.svelte.js';
  import SettingsButton from './SettingsButton.svelte';

  let data = $state(null);
  let error = $state('');
  $effect(() => {
    ui.rev;
    fetch('/api/grades').then((r) => r.json()).then((j) => (data = j)).catch(() => (error = 'Impossible de charger les notes.'));
  });

  const b = $derived(data?.bulletin ?? null);
  const fmt = (n) => (n == null ? '–' : n.toFixed(2).replace('.', ','));
  const fDate = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' });
  const date = (d) => { const t = d ? Date.parse(d) : NaN; return Number.isNaN(t) ? '' : fDate.format(new Date(t)); };
  // Couleur d'une moyenne : sous 10 en rouge, sous 12 en ambre.
  const tone = (n) => (n == null ? '' : n < 10 ? 'late' : n < 12 ? 'soon' : '');
  const graded = (m) => m.evaluations.filter((e) => e.note != null).length;
  const groups = $derived(b ? [['ressource', 'Ressources'], ['sae', 'SAÉ']].map(([k, label]) => ({ k, label, rows: b.modules.filter((m) => m.kind === k) })).filter((g) => g.rows.length) : []);
  const sub = $derived(b ? [b.titre, b.semestre?.annee].filter(Boolean).join(' · ') : '');
</script>

<main class="screen page-inner" aria-label="Notes">
  <header class="appbar"><div class="grow"><h1>Notes</h1>{#if sub}<div class="sub">{sub}</div>{/if}</div><SettingsButton /></header>
  {#if error}<div class="empty"><b>{error}</b></div>{/if}

  {#if data && !data.status.configured}
    <div class="empty"><Icon name="grade" /><b>Bulletin non connecté</b><span>Les notes viennent d'une passerelle ScoDoc. Active-les dans Réglages, Notes : identifiant et mot de passe de ton établissement.</span></div>
  {:else if data}
    {#if data.status.error}<p class="banner err">Bulletin non mis à jour : {data.status.error}</p>{/if}
    {#if b && !b.publie}<p class="banner">Le bulletin de ce semestre n'est pas encore publié par le secrétariat.</p>{/if}

    {#if b}
      {#if b.moyenne != null}
        <div class="gsum">
          <div><span class="l">Moyenne générale</span><b class={tone(b.moyenne)}>{fmt(b.moyenne)}<small> / 20</small></b></div>
          {#if b.rang?.value}<div><span class="l">Rang</span><b>{String(b.rang.value).replace(/ ex$/, '')}<small> / {b.rang.total}</small></b></div>{/if}
        </div>
      {/if}

      {#if b.ues.length}
        <h2 class="grp">Compétences <span class="n">{b.ues.length}</span></h2>
        {#each b.ues as u (u.code)}
          <div class="grade" style="--c:{u.color ?? 'var(--mu)'}">
            <div class="gname"><b><i class="dot"></i>{u.titre}</b>{#if u.rang?.value}<p class="fb">Rang {String(u.rang.value).replace(/ ex$/, ' ex æquo')}{u.rang.total ? ` sur ${u.rang.total}` : ''}</p>{/if}</div>
            <div class="when"><b class={tone(u.moyenne)}>{fmt(u.moyenne)}</b>{#if u.stats?.moy != null}<small>promo {fmt(u.stats.moy)}</small>{/if}</div>
          </div>
        {/each}
      {/if}

      {#each groups as g (g.k)}
        <h2 class="grp">{g.label} <span class="n">{g.rows.length}</span></h2>
        {#each g.rows as m (m.code)}
          <details class="gmod">
            <summary>
              <div class="gname"><b>{m.code} · {m.titre}</b><p class="fb">{[graded(m) ? `${graded(m)} note${graded(m) > 1 ? 's' : ''} sur ${m.evaluations.length}` : m.evaluations.length ? 'Pas encore de note' : 'Aucune évaluation', m.computed ? 'moyenne indicative' : ''].filter(Boolean).join(' · ')}</p></div>
              <div class="when"><b class={tone(m.moyenne)}>{fmt(m.moyenne)}</b>{#if m.stats?.moy != null}<small>promo {fmt(m.stats.moy)}</small>{/if}</div>
              {#if m.evaluations.length}<Icon name="chev" />{/if}
            </summary>
            {#each m.evaluations as e (e.id)}
              <div class="geval">
                <div class="gname"><span>{e.description}</span><small>{[date(e.date), e.coef != null ? `coef. ${fmt(e.coef).replace(/,00$/, '')}` : ''].filter(Boolean).join(' · ')}</small></div>
                <div class="when"><b class={tone(e.note)}>{e.mark ?? fmt(e.note)}</b>{#if e.moy != null}<small>promo {fmt(e.moy)}</small>{/if}</div>
              </div>
            {/each}
          </details>
        {/each}
      {/each}
    {:else if !data.status.error}
      <div class="empty"><Icon name="grade" /><b>Pas encore de bulletin</b><span>Il apparaît ici après la prochaine synchronisation.</span></div>
    {/if}
  {/if}
</main>
