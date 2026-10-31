/* OWNER: interaction-dev — right-button tabletop drag, clamp, drop targets. */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  GW.world.drag = {
    init(state) {},
    update(dt) {},
    begin() {},
    end() {},
    cancel() {},
    isDragging() { return false; },
  };
})();
