// Formulaire Cloudflare de création de token, pré-rempli : permission Workers Scripts : Edit seulement.
// Partagé par l'appli (serveur et interface) ; scripts/setup-lib.mjs en garde une copie, vérifiée égale par un test.
export const TOKEN_URL = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify([{ key: 'workers_scripts', type: 'edit' }]))}&accountId=*&zoneId=all&name=${encodeURIComponent('ecampus mise à jour')}`;
