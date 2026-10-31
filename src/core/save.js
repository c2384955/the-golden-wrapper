/* OWNER: rules-dev — save/load. localStorage only; no DOM/THREE. */
(() => {
  const GW = globalThis.GW;
  const KEY = "golden-wrapper-save";

  GW.core.save = {
    key: KEY,
    load() {
      try {
        const raw = globalThis.localStorage.getItem(KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        if (!data || data.version !== GW.core.SAVE_VERSION) return null;
        return data;
      } catch (error) {
        return null;
      }
    },
    write(data) {
      try {
        globalThis.localStorage.setItem(KEY, JSON.stringify(data));
        return true;
      } catch (error) {
        return false;
      }
    },
    clear() {
      try {
        globalThis.localStorage.removeItem(KEY);
      } catch (error) {
        // Storage can be unavailable under unusual file:// policies.
      }
    },
    has() {
      return !!this.load();
    },
  };
})();
