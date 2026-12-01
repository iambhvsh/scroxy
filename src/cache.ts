/** Open a named Cloudflare edge cache, returning null when unavailable. */
export async function getEdgeCache(name: string): Promise<Cache | null> {
  try {
    return await caches.open(name);
  } catch {
    return null;
  }
}
