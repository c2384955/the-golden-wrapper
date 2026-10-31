/* OWNER: world-dev — pooled particles, halos, light beams, fake shadows. */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  GW.world.fx = {
    init(scene) {},
    update(dt, state) {},
    sugarFlash() {},
    goldenBeam() {},
    clearGolden() {},
    setReducedMotion(value) {},
  };
})();
