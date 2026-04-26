/** Simple marker list you can import into Premiere / similar via CSV. */
export function buildPremiereCsvMarkers({ videoTitle, reviews }) {
  const lines = ["Marker Name,Comment,Start Time,Marker Type"];
  let i = 0;
  for (const r of reviews || []) {
    i += 1;
    const name = `Review ${i}`.replace(/,/g, " ");
    const body = String(r.body || "")
      .replace(/\r?\n/g, " ")
      .replace(/,/g, ";")
      .slice(0, 400);
    lines.push(`${name},${body},00:00:00:00,Comment`);
  }
  lines.push(`Video,${String(videoTitle || "").replace(/,/g, ";")},00:00:00:00,Comment`);
  return lines.join("\n");
}
