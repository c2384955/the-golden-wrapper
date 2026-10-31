/* OWNER: lead — physical tech board and notice board Canvas textures / UV hit. */
(() => {
  const GW = window.GW;
  GW.world = GW.world || {};
  GW.world.board = {
    init(scene) {},
    update(state) {},
    hitFromUV(uv) { return null; },
    promptFor(state, nodeId) { return ""; },
  };
})();
