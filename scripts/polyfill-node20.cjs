// Node 20 compatibility for vitest 5's error reporter (uses Map.groupBy,
// a Node 22 API). Loaded via NODE_OPTIONS in the test script; no-op on Node 22+.
if (typeof Map.groupBy !== "function") {
  Map.groupBy = (items, keyFn) => {
    const out = new Map();
    for (const item of items) {
      const k = keyFn(item);
      const arr = out.get(k);
      if (arr) arr.push(item);
      else out.set(k, [item]);
    }
    return out;
  };
}
