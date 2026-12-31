---
name: eCampus web
description: Un outil calme, cartes blanches, verre dépoli, une seule couleur d'action par thème (Béton et son bleu par défaut).
colors:
  concrete: "#eceae6"
  concrete-rail: "#e5e2dd"
  card-white: "#ffffff"
  raise: "#f3f1ee"
  press: "#e9e6e1"
  hairline: "#e4e1dc"
  hairline-strong: "#d4d0c9"
  ink: "#1c1d1f"
  ink-muted: "#66625c"
  ink-faint: "#625e58"
  action-blue: "#2450b8"
  action-blue-tint: "#e1e7f5"
  late-red: "#c2342a"
  late-tint: "#f9e4e1"
  soon-amber: "#95560d"
  soon-tint: "#f6e9d6"
  done-green: "#1f7a4d"
  done-tint: "#e0f0e6"
  graphite: "#121211"
  graphite-card: "#1d1c1a"
  graphite-raise: "#252422"
  dark-ink: "#efede9"
  dark-action-text: "#8aa6f5"
  dark-action-fill: "#3563d6"
  dark-late: "#ff8378"
  dark-soon: "#eaae62"
  dark-done: "#74d3a0"
  dark-thumb: "#45433f"
  lagon-bg: "#e3ecee"
  lagon-action: "#0b6078"
  lagon-dark-bg: "#0d1416"
  lagon-dark-action-text: "#6cc4de"
  lagon-dark-action-fill: "#1b7690"
  lavande-bg: "#ebe8f2"
  lavande-action: "#6337ab"
  lavande-dark-bg: "#13111a"
  lavande-dark-action-text: "#bda2f5"
  lavande-dark-action-fill: "#7a4fcb"
  rose-bg: "#f3e8ec"
  rose-action: "#99286a"
  rose-dark-bg: "#171114"
  rose-dark-action-text: "#f094c4"
  rose-dark-action-fill: "#b23c80"
  encre-bg: "#f2f2f2"
  encre-action: "#111111"
  encre-dark-bg: "#000000"
  encre-dark-action: "#f5f5f5"
typography:
  display:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "32px"
    fontWeight: 750
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "28px"
    fontWeight: 750
    lineHeight: 1.15
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "19px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.3
  sheet-title:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "22px"
    fontWeight: 750
    lineHeight: 1.2
  time:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "26px"
    fontWeight: 750
    lineHeight: 1
  subtitle:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "18px"
    fontWeight: 650
    lineHeight: 1.3
  body-sm:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 550
    lineHeight: 1.4
  caption:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.35
  micro:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.2
  count:
    fontFamily: "Figtree Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "30px"
    fontWeight: 750
    lineHeight: 1
    letterSpacing: "-0.03em"
rounded:
  xs: "6px"
  sm: "8px"
  smd: "12px"
  md: "14px"
  lg: "18px"
  xl: "22px"
  sheet: "24px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  gutter: "32px"
components:
  button-primary:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.md}"
    padding: "10px 20px"
    height: "48px"
    typography: "{typography.body}"
  button-secondary:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "10px 20px"
    height: "48px"
  button-danger:
    backgroundColor: "{colors.late-red}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.md}"
    height: "48px"
  chip-filter:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "40px"
  chip-filter-active:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.concrete}"
  chip-state-late:
    backgroundColor: "{colors.late-tint}"
    textColor: "{colors.late-red}"
    rounded: "{rounded.sm}"
    height: "28px"
  chip-state-soon:
    backgroundColor: "{colors.soon-tint}"
    textColor: "{colors.soon-amber}"
    rounded: "{rounded.sm}"
    height: "28px"
  chip-state-done:
    backgroundColor: "{colors.done-tint}"
    textColor: "{colors.done-green}"
    rounded: "{rounded.sm}"
    height: "28px"
  card-group:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
  row-item:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    padding: "11px 16px"
    height: "64px"
  row-item-current:
    backgroundColor: "{colors.action-blue-tint}"
  field:
    backgroundColor: "{colors.raise}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "52px"
    padding: "0 16px"
  segmented:
    backgroundColor: "{colors.press}"
    rounded: "{rounded.md}"
    padding: "3px"
  home-card:
    backgroundColor: "{colors.card-white}"
    rounded: "{rounded.xl}"
    padding: "16px"
  sheet:
    backgroundColor: "{colors.card-white}"
    rounded: "{rounded.sheet}"
    padding: "0 20px 20px"
  tabbar:
    backgroundColor: "{colors.concrete}"
    height: "64px"
---

# Design System: eCampus web

## Overview

**Creative North Star: "Béton et verre"**

Le tableau de bord web de eCampus reprend le système de l'appli Android : un outil calme comme une salle de cours du plateau de Saclay. Fond teinté (béton chaud #eceae6 par défaut), cartes blanches à grands rayons, deux cartes en tête pour ce qui compte maintenant (le prochain devoir, le prochain cours) et une seule couleur d'action par thème (le bleu #2450b8 en Béton) réservée à l'action, à la sélection et à l'onglet actif. L'interface se lit en deux secondes : l'échéance la plus proche, puis le prochain cours, puis la liste. Cinq thèmes au choix (Béton, Lagon, Lavande, Rose, Encre), chacun en clair et en sombre ; le sombre de Béton est un graphite chaud, jamais un noir bleuté. Les valeurs hexadécimales de ce document sont celles de Béton, sauf mention d'un autre thème.

Le web ajoute à l'appli de quoi faire tourner une installation : connexion par mot de passe d'appli, bulletin ScoDoc, réglages des notifications Web Push, renouvellement du token, bandeaux de mise à jour et mise à jour en un clic. Ces fonctions prennent la même matière que le reste (lignes dans des cartes blanches, feuilles, boutons texte) : aucune n'a de composant à part.

Le système refuse le tableau de bord sombre à pastilles de couleur par catégorie : la couleur dit l'état (en retard, bientôt, rendu), jamais la matière. Une seule famille de caractères, Figtree, chiffres tabulaires. Le contenu reste le décor ; les ombres sont rares et douces.

**Key Characteristics:**
- Fond teinté, cartes blanches, une encre presque noire (#1c1d1f en Béton).
- Une seule couleur d'action par thème ; l'ambre dit « bientôt », le rouge « en retard », le vert « rendu », dans tous les thèmes.
- Verre dépoli (flou 20px) réservé aux barres fixées (onglets, barre d'action du dépôt).
- Mouvement à ressort amorti, sans rebond ; en mouvement réduit, des fondus seulement.
- Icônes dessinées maison, trait de 1,7 arrondi, pleines quand elles sont actives.
- Cibles tactiles de 44 px minimum ; mode automatique (suit le système), clair ou sombre, réglé à part du thème.

## Colors

Un fond teinté porte des cartes blanches ; la couleur d'action est la seule teinte de marque, les trois couleurs d'état sont fonctionnelles. Web et appli Android partagent `ui/style.css`.

### Themes

`data-palette` sur la page choisit le thème, `data-theme` le mode ; les variables gardent les mêmes noms. La liste est dans `ui/palettes.js`, les valeurs dans `ui/style.css`.

| Thème | Fond clair / sombre | Action clair | Action sombre (texte / plein) |
| --- | --- | --- | --- |
| Béton (défaut) | #eceae6 / #121211 | #2450b8 | #8aa6f5 / #3563d6 |
| Lagon | #e3ecee / #0d1416 | #0b6078 | #6cc4de / #1b7690 |
| Lavande | #ebe8f2 / #13111a | #6337ab | #bda2f5 / #7a4fcb |
| Rose | #f3e8ec / #171114 | #99286a | #f094c4 / #b23c80 |
| Encre | #f2f2f2 / #000000 | #111111 | #f5f5f5 / #f5f5f5 (texte noir sur le plein) |

Chaque thème redéfinit tout ce qui dépend du fond ou de l'encre : surfaces, filets, texte, teinte d'action, barres basses, ombre, voile, pastille des contrôles segmentés, barres du graphique. Les couleurs d'état et de fichiers n'y figurent pas. `test/theme.test.mjs` contrôle les contrastes des dix versions (4,5:1 pour le texte, 3:1 pour les éléments graphiques).

Encre n'a pas de teinte : la couleur d'action est l'encre. La forme prend le relais : boutons texte soulignés, point de devoir en anneau dans l'agenda (plein pour une épreuve), aujourd'hui cerclé.

### Primary
- **Couleur d'action** (bleu #2450b8 en Béton, `--ac` et `--pri`) : boutons principaux, interrupteurs actifs, jour choisi, onglet actif, liens, anneau de focus. Sa teinte (#e1e7f5 en Béton, `--acbg`) marque la ligne courante, les icônes des cartes d'accueil, les bandeaux d'information et les étiquettes DS et Soutenance. En sombre, le texte d'action passe à #8aa6f5 et le fond plein à #3563d6.

### Neutral
- **Béton** (#eceae6, `--bg`) : fond de l'application. Rail #e5e2dd, surface relevée #f3f1ee, appui #e9e6e1.
- **Carte blanche** (#ffffff, `--surf`) : groupes de lignes, panneaux, feuilles.
- **Encre** (#1c1d1f, `--tx`) : texte et filtre actif. Encre secondaire #66625c (`--mu`), tertiaire #625e58 (`--mu2`).
- **Filets** (#e4e1dc, #d4d0c9) : séparateurs décalés de 16px, jamais pleine largeur.
- **Graphite** (sombre : fond #121211, carte #1d1c1a, relevé #252422, encre #efede9).

### Status
- **Rouge retard** (#c2342a, sombre #ff8378), fond #f9e4e1 : en retard, erreur, pastille de la barre d'onglets, déconnexion, moyenne sous 10.
- **Ambre bientôt** (#95560d, sombre #eaae62), fond #f6e9d6 : échéance proche, brouillon, avertissement, moyenne sous 12.
- **Vert rendu** (#1f7a4d, sombre #74d3a0), fond #e0f0e6 : rendu, ajout. Réservé à ce qu'eCampus dit rendu : « Fait », marqué par l'utilisateur, est une pastille neutre avec une coche.
- **Pastilles de fichiers** (`--ft-*`, neuf teintes : doc, pdf, ppt, xls, zip, img, txt, code, média) : tuiles pleines à lettre blanche, identiques dans les deux thèmes.

### Named Rules
**The One Action Color Rule.** Un thème a une seule teinte qui invite à agir (`--ac` en texte, `--pri` en plein) ; elle ne sert jamais à décorer ni à distinguer un cours.
**The State Color Never Changes Rule.** Rouge, ambre, vert, leurs fonds et les teintes de fichiers sont les mêmes dans les cinq thèmes (clair et sombre ont chacun leurs valeurs) : ils disent un état ou un type, pas un goût. Une couleur d'action n'est donc jamais rouge, ambre ni verte.
**The State Not Category Rule.** La couleur code un état (retard, bientôt, rendu), jamais une matière ou un cours. Les points de l'agenda suivent le même code (retard, épreuve en encre, cours en gris, devoir dans la couleur d'action). Dans les notes, la couleur d'une moyenne dit la même chose : rouge sous 10, ambre sous 12, encre sinon ; les couleurs d'UE du bulletin ne sont pas reprises.

## Typography

**Famille unique :** Figtree Variable, embarquée par `@fontsource-variable/figtree`, repli système. Chiffres tabulaires sur tout le corps. Une seule famille, la hiérarchie vient de la graisse (550 à 750) et de la taille, avec un interlettrage serré sur les grands titres.

### Hierarchy
- **Display** (750, 32px, 1.1, -0.025em) : grand titre « À rendre » de l'accueil, titre de l'écran de connexion.
- **Headline** (750, 28px, 1.15, -0.025em) : titre de page et de fiche.
- **Title** (700, 19px, 1.25, -0.015em) : devoir ou cours d'une carte d'accueil (18px quand les deux cartes sont côte à côte). Les titres de feuille font 22px.
- **Count** (750, 30px, 1, -0.03em) : décompte de la carte du devoir, ambre ou rouge selon l'urgence ; l'heure du cours en 26px ; moyenne générale du bulletin.
- **Body** (400-600, 16px, 1.45) : lignes de liste (600), texte courant ; prose limitée à 66ch.
- **Label** (600-650, 14px) : sous-titres, groupes, méta ; pastilles d'état à 13px, onglets à 12px.

## Layout

Pensé pour le téléphone d'abord (environ 360 x 780). Un seul flux vertical ; les groupes sont des cartes à 12px de la marge ; en-têtes de groupe en retrait de 32px. Les écrans défilent sous une barre d'application collante de 56px et au-dessus d'une barre d'onglets de 64px.

- **Téléphone** (jusqu'à 599px) : cinq onglets en bas (À rendre, Cours, Agenda, Notes, Annonces), pager horizontal à accroche entre les vues, détail en plein écran.
- **Tablette portrait** (600 à 860px) : même mise en page, centrée sur une colonne de 640px.
- **Tablette paysage et bureau** (861px et plus) : rail de 240px (76px entre 861 et 1100px), liste de 340 à 440px, détail à droite sur fond carte ; plus d'onglets en bas. Les écrans sans détail (Cours, Agenda, Notes, Annonces) se centrent sur une colonne de 720px. L'agenda s'ouvre en mois entier.
- **Rythme** : 4, 8, 12, 16, 20 et 32px ; lignes de liste de 64px minimum.

## Elevation & Depth

Presque plat : la profondeur vient d'abord du ton (béton, carte blanche, relevé) puis de deux matières seulement.

**Shadow Vocabulary**
- **Cartes d'accueil** : blanches et opaques, `0 1px 2px rgba(28,29,31,.05), 0 12px 32px -14px rgba(28,29,31,.22)` (`--shadow`). La carte de connexion la reprend.
- **Barres basses** (onglets, barre d'action du dépôt) : fond béton à 82%, flou 20px saturé à 170%, filet haut.
- En sombre, les cartes se détachent par un filet intérieur d'1px plutôt que par une ombre.

### Named Rules
**The Glass Is Rare Rule.** Le verre ne sert qu'aux barres fixées (onglets, barre d'action) ; une carte de contenu est toujours blanche et opaque. Sous « transparence réduite » ou contraste élevé, le verre devient une surface pleine.

## Shapes

Grands rayons doux : cartes et panneaux 18px, cartes d'accueil et de connexion 22px, feuilles 24px en haut (24px partout sur grand écran), boutons et champs 14px, pastilles de filtre et d'onglet en pilule, pastilles d'état 8px (6px en petit). Aucun trait épais ; les contours sont des filets d'1 à 1,5px en ombre intérieure.

## Components

### Buttons
Pleins et francs, 48px de haut, rayon 14px, graisse 650 ; le texte peut passer sur deux lignes (rembourrage vertical de 10px). **Principal** : fond d'action, texte `--onpri` (blanc, noir en Encre sombre), « Voir ce devoir » dans la carte du devoir, « Ajouter des fichiers » du dépôt. **Secondaire** : carte blanche avec filet intérieur #d4d0c9. **Danger** : fond rouge. Appui : léger rétrécissement (0,98) et assombrissement ; désactivé à 50%. Variante `sm` de 40px. Le bouton texte (`tbtn`) est de la couleur d'action (souligné en Encre), 44px de haut ; il porte les actions des lignes de réglages.

### Choix du thème
Réglages, Affichage : « Thème » est un groupe de boutons radio, cinq vignettes aux couleurs de chaque thème dans le mode en cours, avec son nom écrit ; la vignette choisie porte un anneau, une coche et son nom en gras. Cinq colonnes, trois sous 360px. « Mode » (Auto, Clair, Sombre) est un contrôle segmenté pleine largeur en dessous.

### Chips
Filtres de cours (visibles pendant la recherche) : pilule blanche de 40px avec filet ; actif en encre pleine, texte béton, sans point de couleur. Pastilles d'état : 28px, rayon 8px, fond teinté et texte de la couleur d'état ; brouillon en contour ambre.

### Cards / Containers
Le groupe est une carte blanche à 18px de rayon qui contient des lignes séparées par un filet décalé. Le panneau de fiche est une carte blanche à 16px de remplissage. Pas de carte imbriquée dans une carte. Le bulletin ScoDoc suit la même règle : compétences, ressources et SAÉ sont des groupes ; une ressource se déplie sur ses évaluations, sur fond relevé, et une évaluation sur son détail (plus basse, moyenne, plus haute, poids par compétence). La répartition de la promo s'y ouvre à la demande : une barre grise par point, celle de l'utilisateur dans la couleur d'action avec la mention « Toi ».

### Row Items
Ligne de 64px minimum : titre 600 sur 2 lignes maximum, sous-titre gris, échéance à droite (rouge ou ambre selon l'état), chevron gris ; la ligne courante prend la teinte d'action, et son échéance en retard ou proche est posée sur une pastille de carte (contraste). La ligne d'un test (pastille neutre « Test ») ouvre eCampus et porte à droite, à part, un bouton texte « Fait » (« Annuler » une fois marqué). Une tâche perso a la même ligne en deux parties : toucher la ligne ouvre sa feuille, la pastille neutre « Perso » précède la matière, et « Fait » est à part. Les groupes « Rendus » (« Rendus et faits » s'il y en a) et « Anciens » (retards de plus de 30 jours, dates en encre et non en rouge) se replient ; « Anciens » est le dernier et part replié.

### Inputs
Champ de 52px, fond relevé, filet intérieur d'1px ; focus : filet d'action de 1,5px. Zone de note à rayon 16px, taille automatique. Les champs de connexion à eCampus, de mot de passe d'appli et de token suivent le même gabarit.
- **Note simulée** (onglet Notes) : champ de 76 px à la place de la note, 44 px de haut, filet, chiffres tabulaires centrés ; la vraie note reste en repère. Valeur refusée : filet rouge et phrase sous le libellé.

### Banners
Bandeau de 18px de rayon : ambre pour un avertissement, rouge pour une erreur, teinte d'action pour une information. Le bandeau de mise à jour et les messages du projet sont des bandeaux à teinte d'action avec un bouton de fermeture de 44px ; la mise à jour en un clic y devient un bouton principal.
- **Simulation** : bandeau teinte d'action collé sous la barre, avec la moyenne générale simulée et « Quitter ». Tout chiffre qui n'est pas de ScoDoc porte la mention « simulation » et son écart signé, sans couleur propre.

### Navigation
Barre d'onglets de 64px, cinq entrées, icône dans une pilule de 56 x 30, active dans la couleur d'action avec icône pleine, pastille rouge de retard. Sur grand écran : rail à gauche, entrée active en carte blanche avec texte d'action, état de la synchro et Réglages en bas. Ouvrir une fiche la fait arriver de la droite pendant que la liste recule de 25% et s'assombrit (0,42s) ; le retour refait le même chemin (0,34s). Changer d'onglet ou de thème est un fondu de 0,24s, l'ancienne image restant opaque dessous.

### Feuilles
Les réglages, la connexion à eCampus, le renouvellement du token, les notes ScoDoc, l'emploi du temps, la mise à jour en un clic et les notes de version sont des feuilles. Sur téléphone, elles montent du bas (24px de rayon en haut), se ferment par la poignée, par le bouton « Fermer » ou par Échap ; sur grand écran, ce sont des panneaux centrés de 560px. Les réglages se rangent en cinq groupes de cartes : Rappels, Synchronisation, Compte, Affichage, Appli, puis la déconnexion à part.

### Signature Component : les deux cartes d'accueil
Deux cartes blanches de même gabarit (22px de rayon, 16px de marge intérieure, 176px de haut minimum) en tête de l'accueil, empilées sur téléphone, côte à côte de 600 à 860px, empilées dans la colonne de liste au-delà. Le devoir vient en premier, le cours ensuite ; ordre inverse dans l'appli Android (`coursEnPremier` de `plateforme.js`), où l'écran s'appelle « Accueil » et où un cours commencé laisse aussitôt la place au suivant. **Devoir** : tuile à teinte d'action et icône d'envoi, « À rendre », titre, décompte, cours et échéance, puis deux boutons, « Voir ce devoir » (principal) et « Voir la liste » (secondaire, fait défiler jusqu'à la liste). Elle montre la prochaine échéance à venir ; un retard n'y vient que s'il n'y a rien à venir, le plus récent d'abord. Pour un test : icône crayon, « Test à faire », « Ouvrir le test » (principal) et « Fait » (secondaire). **Cours** : tuile à teinte d'action et icône d'agenda, « Prochain cours » (ou « Cours en cours »), matière, heure de début en grand, horaire, type, salle et enseignant, puis « Voir l'agenda » ; toute la carte ouvre l'Agenda sur le jour du cours. Le devoir ou le test de la carte n'est pas répété dans la liste ; quand sa fiche est ouverte sur grand écran, la carte porte un anneau d'action de 2px. Sans emploi du temps, la carte du cours n'apparaît pas.

### Dépôt de fichiers
Au toucher, « Ajouter des fichiers » est un bouton principal pleine largeur. À la souris, c'est une zone de glisser-déposer : fond carte, pointillés de 1,5px, teinte d'action au survol et quand un fichier la survole. La barre d'action (verre dépoli) apparaît dès qu'un dépôt est prêt.

### Partage reçu (Android)
Une feuille « Ajouter à un devoir » : les fichiers reçus (lignes de fichier, fond relevé), puis « Pour quel devoir ? », une ligne par devoir qui accepte un fichier, la prochaine échéance d'abord. Toucher une ligne ajoute au dépôt préparé et ouvre la fiche ; « Fermer » efface les copies. La feuille ne contient jamais de bouton d'envoi.

### Widget Android
Police du système (un widget ne charge pas Figtree), couleurs du thème et du mode choisis, reprises de `ui/style.css` (test `mobile/test/widget.test.mjs`). Fond carte, liseré 1dp, rayon 22dp. En-tête « À rendre » en couleur d'action, heure de la dernière synchro à droite. Petit (2 × 2) : une échéance, délai à 40sp. Large (4 × 2) : deux lignes. Grand (4 × 3) : trois lignes et le prochain cours. Délai en heures sous 24 h, puis en jours de calendrier (« demain » vaut « 1 j ») ; orange sous 48 h, rouge en retard. Chaque ligne se lit en une phrase.

### Mouvement
Une seule courbe pour les déplacements, `--spring` (cubic-bezier(.32,.72,0,1), ressort amorti critique, sans rebond). Feuilles : entrée par le bas en 0,44s, sortie par le même chemin en 0,26s accélérée, depuis la position affichée (doigt lâché compris, l'élan projeté décide de la fermeture) ; rouverte pendant sa sortie, une feuille reste affichée. Pastille des contrôles segmentés : glissement de 0,36s. Retour tactile dès l'appui : rétrécissement de 0,98 à 0,985 et teinte. L'icône d'onglet qui devient active se resserre puis revient (0,42s). Sous `prefers-reduced-motion` : aucun déplacement ni mise à l'échelle, des fondus de 0,18 à 0,2s, les changements de couleur restent.

Les navigateurs récents seulement ont `:has()`, `Animation.finished` et `scrollend` : le code n'en dépend pas. Les états passent par des classes explicites (`item chev`, `body withbar`), la fin d'une animation par `onfinish`, la fin d'un glissement de pager par une minuterie de 150 ms quand `scrollend` manque. Sans transitions de vue, les écrans changent sans animation.

### Segmented control et interrupteur
Rail gris (`--press`) avec pastille blanche qui glisse ; interrupteur 51 x 31 qui prend la couleur d'action quand il est actif (bouton `--onpri`). Les deux ont une zone tactile de 44px (pseudo-élément qui déborde du rail).

## Do's and Don'ts

### Do:
- **Do** réserver la couleur d'action du thème (`--ac`, `--pri`) à l'action, à la sélection et à l'onglet actif, et passer par les variables, jamais par une valeur écrite.
- **Do** coder la couleur par l'état : ambre #95560d pour « bientôt », rouge #c2342a pour « en retard », vert #1f7a4d pour « rendu ».
- **Do** garder des cibles d'au moins 44px et des lignes de liste de 64px.
- **Do** dessiner les icônes sur grille de 24, trait de 1,7 arrondi, variante pleine pour l'état actif (`name-f`).
- **Do** séparer les lignes par un filet décalé de 16px sur une carte blanche à 18px de rayon.
- **Do** donner au thème sombre un graphite chaud (#121211) et remplacer les ombres par un filet intérieur.
- **Do** rendre le verre en surface pleine sous `prefers-reduced-transparency` ou `prefers-contrast: more`.
- **Do** faire sortir un élément par le chemin de son entrée, depuis sa position affichée.
- **Do** ranger toute fonction ajoutée dans une ligne de réglages, une feuille ou un bandeau existants avant d'inventer un composant.

### Don't:
- **Don't** colorer un cours, une matière, une UE ou une catégorie : pas de pastilles de couleur par cours.
- **Don't** utiliser une seconde couleur d'action dans un thème ni un dégradé de marque ; pas de noir bleuté en Béton.
- **Don't** changer une couleur d'état d'un thème à l'autre.
- **Don't** appliquer le verre à une carte de contenu ou en empiler deux.
- **Don't** introduire une deuxième famille de caractères ; la hiérarchie passe par la graisse et la taille.
- **Don't** imiter l'identité visuelle de l'Université Paris-Saclay ni de Moodle.
- **Don't** utiliser de glyphes de texte à la place des icônes dessinées.
- **Don't** faire rebondir une animation que rien n'a lancée avec élan, ni faire attendre une animation avant de rendre la main.
- **Don't** écrire une règle qui ne marche qu'avec `:has()`, `Animation.finished` ou `scrollend`.
