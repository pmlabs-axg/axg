export function publicAssetPath(path: string) {
  // Dev uses Vite base `./`; relative URLs break on nested routes (e.g. /topology).
  // Normalize to a root-absolute base so public/ assets always resolve correctly.
  let base = import.meta.env.BASE_URL || "/";
  if (base === "./") base = "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}${path.replace(/^\/+/, "")}`;
}

export function routerBasePath() {
  const configured = import.meta.env.VITE_ROUTER_BASE_PATH;
  const base = configured || import.meta.env.BASE_URL || "";
  if (!base || base === "./" || base === "/") return undefined;
  return `/${base.replace(/^\/+|\/+$/g, "")}`;
}
