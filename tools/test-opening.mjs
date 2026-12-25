import test from 'node:test';
import assert from 'node:assert/strict';
import { openingPose } from '../src/opening.js';
import { FOV_LIMITS, APP_VERSION } from '../src/config.js';
import { CHANGELOG } from '../src/changelog.js';

test('本地单文件按 FPV 默认位置与水平视场打开', () => {
  assert.equal(FOV_LIMITS.default, 115);
  assert.equal(CHANGELOG[0].version, APP_VERSION);
  assert.deepEqual(openingPose(null), {position: [0,1.5,0], yaw: 0, distance: 1});
});
test('作品相机使用位置和水平朝向，不覆盖默认视场', () => {
  const pose = openingPose({position: [2,3,1], target: [5,7,1], fov: 45});
  assert.deepEqual(pose, {position: [2,3,1], yaw: -90, distance: 5});
  assert.equal(openingPose({position:[1,2,3], target:[1,2,2]}).yaw, 0);
});
test('无效机位回退，垂直视线不产生无效航向', () => {
  assert.deepEqual(openingPose({position:[NaN,1,1],target:[1,1,1]}), openingPose(null));
  assert.equal(openingPose({position:[1,2,3],target:[1,5,3]}).yaw, 0);
});
