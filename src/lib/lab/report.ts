function escapePdf(text: string) {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapLine(line: string, width = 90): string[] {
  const words = line.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > width) {
      if (current) lines.push(current);
      current = word.slice(0, width);
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

/** Printable laboratory report. Values are included only for a released order. */
export function downloadLabReport(input: {
  ticketCode: string;
  patientName: string;
  doctorName: string;
  conclusion: string;
  results: Array<{ name: string; value: string; unit: string; range: string; flag: string }>;
}) {
  const lines = [
    "Gura Hospital",
    "Laboratory report",
    `Ticket ${input.ticketCode}`,
    `Patient ${input.patientName}`,
    `Ordering doctor ${input.doctorName}`,
    "",
    "Your doctor's note",
    input.conclusion,
    "",
    "Results",
    ...input.results.flatMap((row) => [
      row.name,
      `${row.value} ${row.unit}`.trim() + ` · range ${row.range || "—"} · ${row.flag}`,
    ]),
    "",
    "Released by your doctor. This report does not include other chart notes.",
  ].flatMap((line) => wrapLine(line));

  const ops = ["BT", "/F1 14 Tf", "54 760 Td"];
  lines.slice(0, 42).forEach((line, index) => {
    if (index === 0) {
      ops.push(`(${escapePdf(line)}) Tj`);
      return;
    }
    ops.push("/F1 11 Tf", "0 -16 Td", `(${escapePdf(line)}) Tj`);
  });
  ops.push("ET");
  const stream = ops.join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj ${object} endobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n`;
  body += "0000000000 65535 f \n";
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;

  const blob = new Blob([body], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `gura-lab-${input.ticketCode}.pdf`;
  link.click();
  URL.revokeObjectURL(url);
}
