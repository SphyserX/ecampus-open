import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelHint } from '../ui/channel.js';
import { dockerSteps } from '../web/src/lib/docker-steps.js';

test('texte sous le choix du canal : dit ce que fait chaque canal, et qu\'une version dev reste installée au retour en stable', () => {
  assert.equal(channelHint('stable', '1.7.0'), 'Versions testées, conseillées');
  assert.equal(channelHint('dev', '1.7.0'), 'Nouveautés en avance, bugs possibles');
  assert.equal(channelHint('dev', '1.7.0-dev.1'), 'Nouveautés en avance, bugs possibles');
  assert.equal(channelHint('stable', '1.7.0-dev.1'), 'Tu gardes la 1.7.0-dev.1 jusqu\'à la prochaine version stable');
  assert.equal(channelHint('stable', undefined), 'Versions testées, conseillées', 'vue d\'ensemble pas encore chargée');
});

test('commandes Docker : étiquette exacte pour une version dev, retour sur main ensuite', () => {
  const up = 'docker compose up -d --build';
  assert.deepEqual(dockerSteps('1.6.1', '1.7.0'), ['git pull', up]);
  assert.deepEqual(dockerSteps('1.6.1', '1.7.0-dev.1'), ['git fetch --tags', 'git checkout v1.7.0-dev.1', up]);
  assert.deepEqual(dockerSteps('1.7.0-dev.1', '1.7.0'), ['git checkout main', 'git pull', up]);
});
