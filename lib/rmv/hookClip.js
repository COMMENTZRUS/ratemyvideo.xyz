/** Use Media Fragments URI for hook-only review (supported by most browsers for MP4/WebM). */
export function hookClipUrl(blobUrl, seconds) {
  if (!blobUrl || !/^https?:\/\//i.test(blobUrl)) return blobUrl || "";
  const s = Math.min(120, Math.max(3, Number(seconds) || 10));
  const base = blobUrl.split("#")[0];
  return `${base}#t=0,${s}`;
}
