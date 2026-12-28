<script>
  // Avertissement montré une seule fois, avant la connexion : appli non affiliée, qui dépend de sites qu'elle ne contrôle pas.
  import Sheet from '../../../../ui/Sheet.svelte';
  import { ui, noticeRead } from './store.svelte.js';
</script>

<Sheet open={ui.notice} onclose={noticeRead} title="Avant de commencer">
  <p class="hint-p"><b>Appli non officielle.</b> Elle n'est affiliée ni à l'UVSQ, ni à l'université Paris-Saclay, ni à Moodle.</p>
  <p class="hint-p"><b>Elle peut cesser de marcher à tout moment</b> si eCampus, la page de connexion ou le site des notes change. Pour un rendu important, vérifie toujours sur eCampus.</p>
  <button class="btn pri block" onclick={noticeRead}>J'ai compris</button>
</Sheet>
