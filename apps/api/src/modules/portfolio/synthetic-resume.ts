export function syntheticResume(
  lines: string[] = [
    'Synthetic Candidate',
    'Professional headline',
    'Platform engineer',
    'Technical skills',
    'TypeScript and MongoDB',
    'Work experience',
    'Platform engineer at Example Studio',
    'Education',
    'BS Computer Science',
    'Certifications',
    'Example Cloud Certificate',
    'Projects',
    'Built a synthetic event processor',
    'Professional summary',
    'Builds reliable internal services.',
  ],
  pageCount = 1,
) {
  let pdf = '%PDF-1.4\n';
  const stream =
    'BT /F1 11 Tf 12 TL 25 760 Td\n' +
    lines.map((line) => '(' + line.replace(/[()\\]/g, '\\$&') + ') Tj T*').join('\n') +
    '\nET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' +
      Array.from({ length: pageCount }, (_, i) => i + 5 + ' 0 R').join(' ') +
      '] /Count ' +
      pageCount +
      ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + 'endstream',
    ...Array.from(
      { length: pageCount },
      () =>
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>',
    ),
  ];
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf);
    pdf += index + 1 + ' 0 obj\n' + object + '\nendobj\n';
    return offset;
  });
  const xref = Buffer.byteLength(pdf);
  pdf +=
    'xref\n0 ' +
    (objects.length + 1) +
    '\n0000000000 65535 f \n' +
    offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' +
    (objects.length + 1) +
    ' /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  return Buffer.from(pdf);
}
