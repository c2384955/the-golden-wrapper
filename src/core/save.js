/* OWNER: core-rules (rules) - localStorage save slot. Versioned (v6, reads
 * v1-v5 and migrates them through normalizeData), sanitised, file:// safe. */
/* Pure rules: no THREE / DOM / browser globals. Attaches to globalThis.GW. */
(() => {
  const GW = globalThis.GW;
  GW.core = GW.core || {};
  const KEY = "golden-wrapper-save";
  const ACCEPTED_VERSIONS = [1, 2, 3, 4, 5, 6];

  // Accessing localStorage itself can throw (sandboxed file://, private modes,
  // storage disabled). Every operation degrades to "no save" instead of failing.
  function storage() {
    try {
      const store = globalThis.localStorage;
      return store || null;
    } catch (error) {
      return null;
    }
  }

  function load() {
    const store = storage();
    if (!store) return null;
    let raw = null;
    try {
      raw = store.getItem(KEY);
    } catch (error) {
      return null;
    }
    if (!raw) return null;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return null;
    }
    if (!parsed || typeof parsed !== "object") return null;
    const version = Math.floor(Number(parsed.version));
    if (ACCEPTED_VERSIONS.indexOf(version) < 0) return null;
    // normalizeData migrates v1-v5 payloads to the canonical v6 shape.
    const data = GW.core.normalizeData(parsed);
    if (!data) return null;
    // Only a started shift is a resumable shift ("CONTINUE" must never resume
    // an empty title-screen state).
    if (!data.started) return null;
    return data;
  }

  // Always writes v6, whatever the caller passes in (legacy input is migrated).
  function write(data) {
    if (!data || typeof data !== "object") return false;
    const store = storage();
    if (!store) return false;
    const normalized = GW.core.normalizeData(data);
    if (!normalized || !normalized.started) return false;
    try {
      store.setItem(KEY, JSON.stringify(normalized));
      return true;
    } catch (error) {
      return false;
    }
  }

  function clear() {
    const store = storage();
    if (!store) return;
    try {
      store.removeItem(KEY);
    } catch (error) {
      // Storage unavailable: there is nothing to clear.
    }
  }

  function has() {
    return load() !== null;
  }

  GW.core.save = {
    key: KEY,
    version: GW.core.SAVE_VERSION,
    acceptedVersions: ACCEPTED_VERSIONS.slice(),
    load,
    write,
    clear,
    has,
  };
})();
