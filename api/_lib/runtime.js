// Clock and network access live here so the simulation and the local dev server can substitute their own.
export const runtime = {
    now: () => Date.now(),
    fetch: (url, init) => fetch(url, init)
};
