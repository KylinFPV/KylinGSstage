import { SceneIntro, sceneIntroCameraAngles } from './fpv/scene-intro.js';
import { SkyIntro } from './fpv/sky-intro.js';

export function installSceneIntro(viewer, opening) {
  if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => {};
  const { app, events } = viewer;

  const intro = new SceneIntro();
  const sky = new SkyIntro();
  const input = new AbortController();
  let started = false, disposed = false, interrupted = false;
  let timer, firstFrame, raf, settlingAt;

  function release() {
    if (interrupted) return;
    interrupted = true;
    input.abort();
    viewer.finishIntroCamera();
  }
  function stop() {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    app.root.off('childinsert', prepare);
    firstFrame?.off();
    release();
    intro.stop();
    sky.stop();
    app.renderNextFrame = true;
  }
  function pose(t) {
    if (interrupted) return;
    const { yaw, pitch } = sceneIntroCameraAngles(t);
    viewer.setIntroCameraPose(opening.position, opening.yaw + yaw, pitch);
  }
  function frame(now) {
    if (disposed) return;
    if (!interrupted && Array.from(navigator.getGamepads?.() ?? []).some(p =>
      p && (p.buttons.some(b => b.pressed) || p.axes.some(a => Math.abs(a) > 0.18)))) release();
    if (settlingAt === undefined) intro.tick(now);
    if (!intro.isPlaying) {
      // FPV settles its final +10° tilt to the normal level view over 500 ms.
      if (interrupted || matchMedia('(prefers-reduced-motion: reduce)').matches) { stop(); return; }
      sky.stop();
      settlingAt ??= now;
      const t = Math.min(1, (now - settlingAt) / 500);
      const pitch = sceneIntroCameraAngles(1).pitch * (1 - t * t * (3 - 2 * t));
      viewer.setIntroCameraPose(opening.position, opening.yaw, pitch);
      if (t >= 1) stop();
      else raf = requestAnimationFrame(frame);
      return;
    }
    sky.update(app.scene, intro.progress, intro.direction);
    pose(intro.cameraProgress);
    app.renderNextFrame = true;
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (disposed || started) return;
    started = true;
    clearTimeout(timer);
    intro.play();
    for (const type of ['pointerdown','pointermove','wheel','keydown','touchstart']) {
      window.addEventListener(type, event => {
        if (event.isTrusted && (type !== 'pointermove' || event.buttons)) release();
      }, { capture: true, passive: true, signal: input.signal });
    }
    raf = requestAnimationFrame(frame);
  }
  function prepare(entity) {
    if (disposed || !entity?.gsplat?.unified) return;
    app.root.off('childinsert', prepare);
    // Use the unrotated camera right vector even if the viewer has not yet initialized its controls.
    const angle = opening.yaw * Math.PI / 180;
    intro.prepare(entity, { right: { x: Math.cos(angle), z: -Math.sin(angle) } });
    if (intro.progress === null) { stop(); return; }
    sky.update(app.scene, intro.progress, intro.direction);
    pose(0);
    app.renderNextFrame = true;
    if (viewer.state.loaded) start();
    else firstFrame = events.once('firstFrame', start);
  }
  timer = setTimeout(stop, 60000);
  app.root.on('childinsert', prepare);
  prepare(app.root.findByName('gsplat'));
  return stop;
}
