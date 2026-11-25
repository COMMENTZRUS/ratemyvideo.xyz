function escapeCsvCell(raw, maxLen = 400) {
  let text = String(raw || "")
    .replace(/\r?\n/g, " ")
    .trim()
    .slice(0, maxLen);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Marker list you can import into Premiere / NLEs via CSV. */
export function buildPremiereCsvMarkers({ videoTitle, reviews }) {
  const lines = ["Marker Name,Comment,Start Time,Marker Type"];
  let i = 0;
  for (const r of reviews || []) {
    i += 1;
    lines.push(`${escapeCsvCell(`Review ${i}`, 60)},${escapeCsvCell(r.body, 400)},00:00:00:00,Comment`);
  }
  lines.push(`Video,${escapeCsvCell(videoTitle, 200)},00:00:00:00,Comment`);
  return lines.join("\n");
}
