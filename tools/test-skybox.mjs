// Run with Node 22+: node --test tools/test-skybox.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CDN, readSceneSkybox, readSceneLinkSkybox, resolveSupersplatScene } from '../src/supersplat.js';

const dir = `${CDN}/a1b2c3d4/v1`;
const settingsUrl = `${dir}/settings.json`;

test('resolve documented legacy and optional box skyboxes, not unsupported dome projections', () => {
  assert.equal(readSceneSkybox({ background: { skyboxUrl: 'sky.webp' } }, settingsUrl), `${dir}/sky.webp`);
  assert.equal(readSceneSkybox({ background: { skybox: { url: 'sky.webp', projection: 'box' } } }, settingsUrl), `${dir}/sky.webp`);
  assert.equal(readSceneSkybox({ background: { skybox: { url: 'sky.webp' } } }, settingsUrl), `${dir}/sky.webp`);
  assert.equal(readSceneSkybox({ background: { skybox: { url: 'sky.webp', projection: 'dome' } } }, settingsUrl), null);
  assert.equal(readSceneSkybox({}, settingsUrl), null);
  for (const invalid of [null, '', 'javascript:alert(0)', 'file:///x.webp', 'https://user:pass@example.com/x.webp']) {
    assert.equal(readSceneSkybox({ background: { skyboxUrl: invalid } }, settingsUrl), null);
  }
});

test('honor explicit HTTP(S) skybox query of a valid source link', () => {
  const sky = encodeURIComponent('https://example.com/sky.webp');
  assert.equal(readSceneLinkSkybox(`https://superspl.at/scene/a1b2c3d4?skybox=${sky}`), 'https://example.com/sky.webp');
  assert.equal(readSceneLinkSkybox(`a1b2c3d4?skybox=${sky}`), 'https://example.com/sky.webp');
  assert.equal(readSceneLinkSkybox(`https://example.com/scene/a1b2c3d4?skybox=${sky}`), null);
  assert.equal(readSceneLinkSkybox(`https://superspl.at/scene/a1b2c3d4?skybox=${sky}&skyprojection=dome`), null);
  assert.equal(readSceneLinkSkybox('a1b2c3d4?skybox=javascript%3Aalert%280%29'), null);
});

test('resolve source settings once without downloading scene assets', async () => {
  const requests = [];
  const fetchFn = async (url, opts = {}) => {
    requests.push([url, opts.method ?? 'GET']);
    if (opts.method === 'HEAD') {
      return { status: [settingsUrl, `${dir}/meta.json`].includes(url) ? 200 : 404 };
    }
    assert.equal(url, settingsUrl);
    return {
      ok: true,
      json: async () => ({ background: { skyboxUrl: 'sky.webp' }, cameras: [{ initial: {
        position: [1, 2, 3], target: [0, 0, 0], fov: 75,
      } }] }),
    };
  };
  const scene = await resolveSupersplatScene('a1b2c3d4', { fetchFn });
  assert.equal(scene.skyboxUrl, `${dir}/sky.webp`);
  assert.equal(scene.camera.fov, 75);
  assert.equal(requests.filter(([, method]) => method === 'GET').length, 1);
});
