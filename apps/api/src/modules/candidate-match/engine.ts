import {
  matchGroups,
  matchOutput,
  type JobContent,
  type MatchCoverage,
  type MatchEvidence,
  type MatchGroup,
  type MatchOutput,
  type MatchRequirement,
  type ResumeAnalysisResult,
} from '@talentflow/shared';

export const matchAlgorithmVersion = 1;

const skills = [
  ['JavaScript', 'JS', 'ECMAScript'],
  ['TypeScript', 'TS'],
  ['Node.js', 'NodeJS', 'Node JS'],
  ['React', 'React.js', 'ReactJS'],
  ['Vue.js', 'VueJS', 'Vue JS'],
  ['Angular'],
  ['Svelte'],
  ['Python'],
  ['Java'],
  ['Kotlin'],
  ['Swift'],
  ['Rust'],
  ['Go', 'Golang'],
  ['C'],
  ['C++', 'CPP'],
  ['C#', 'C Sharp'],
  ['.NET', 'dotnet'],
  ['PHP'],
  ['Ruby'],
  ['Scala'],
  ['R'],
  ['SQL'],
  ['PostgreSQL', 'Postgres'],
  ['MongoDB', 'Mongo DB'],
  ['MySQL'],
  ['SQLite'],
  ['Redis'],
  ['DynamoDB'],
  ['GraphQL'],
  ['HTML', 'HTML5'],
  ['CSS', 'CSS3'],
  ['Tailwind CSS', 'Tailwind'],
  ['Express', 'Express.js', 'ExpressJS'],
  ['Next.js', 'NextJS'],
  ['Django'],
  ['Flask'],
  ['Spring Boot'],
  ['React Native'],
  ['AWS', 'Amazon Web Services'],
  ['Azure', 'Microsoft Azure'],
  ['Google Cloud', 'GCP'],
  ['Docker'],
  ['Kubernetes', 'K8s'],
  ['Terraform'],
  ['Git'],
  ['GitHub Actions'],
  ['Jenkins'],
  ['CI/CD'],
  ['REST APIs', 'REST API', 'RESTful APIs'],
  ['Linux'],
  ['Playwright'],
  ['Vitest'],
  ['Jest'],
  ['Accessibility', 'WCAG'],
  ['Figma'],
  ['UX Research', 'User Research'],
  ['Project Management'],
  ['Data Analysis'],
  ['Excel', 'Microsoft Excel'],
  ['Tableau'],
  ['Power BI'],
  ['Machine Learning'],
] as const;
const qualifications = [
  [
    'Bachelor’s degree in computer science',
    "bachelor's degree in computer science",
    'bachelor degree in computer science',
    'bachelor of science in computer science',
    'bs computer science',
    'bs in computer science',
    'bsc computer science',
  ],
  [
    'Master’s degree in computer science',
    "master's degree in computer science",
    'master degree in computer science',
    'master of science in computer science',
    'ms computer science',
    'ms in computer science',
    'msc computer science',
  ],
  ['PMP', 'Project Management Professional'],
  ['Certified ScrumMaster', 'CSM'],
  ['AWS Certified Solutions Architect', 'AWS Certified Solutions Architect Associate'],
  ['Certified Kubernetes Administrator', 'CKA'],
  ['CompTIA Security+', 'Security+'],
] as const;

const normalized = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[‐‑–—]/g, '-')
    .replace(/\s+/gu, ' ')
    .trim();
const lookup = (sets: readonly (readonly string[])[]) =>
  new Map(sets.flatMap((item) => item.map((alias) => [normalized(alias), item] as const)));
const skillLookup = lookup(skills);
const qualificationLookup = lookup(qualifications);
const sensitive =
  /\b(?:age|aged|birth(?:day|date)?|gender|sex|ethnicity|race|racial|religion|citizenship|nationality|marital|disability|pregnan\w*|sexual orientation|family status|veteran status|photo|address|phone|email|passport)\b|@|https?:\/\//iu;
const ambiguous =
  /\b(?:no|not|never|without|lack\w*|learning|studying|interested|beginner|exposure|aspir\w*|pursuing|planned|in progress|pending|expired|familiarity|coursework|training for|seeking|desired|expected)\b/iu;
const oneCharacterSkill = /^(?:go|c|r)$/i;
const qualificationsSuffix = /\s+(?:is\s+)?(?:required|preferred)$/i;
const delimit = '[\\p{L}\\p{N}_+#]';
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function mention(line: string, aliases: readonly string[], standalone = false) {
  const source = normalized(line);
  for (const alias of aliases) {
    const label = normalized(alias);
    if (oneCharacterSkill.test(label) && (standalone ? source !== label : true)) continue;
    const match = new RegExp(
      '(?<!' + delimit + ')' + escape(label) + '(?!' + delimit + ')',
      'u',
    ).exec(source);
    if (
      match &&
      !(label === 'react' && /^\s+native\b/u.test(source.slice(match.index + match[0].length)))
    )
      return match[0];
  }
}

function distinct(excerpts: MatchEvidence[]) {
  return [...new Map(excerpts.map((item) => [item.page + ':' + item.text, item])).values()].slice(
    0,
    10,
  );
}
type Source = { page: number; text: string; standalone?: boolean };
type Verdict = Omit<MatchRequirement, 'key' | 'group' | 'label'>;
function compare(aliases: readonly string[], sources: Source[]): Verdict {
  const evidence: MatchEvidence[] = [];
  const unclear: MatchEvidence[] = [];
  for (const source of sources) {
    if (sensitive.test(source.text)) continue;
    const token = mention(source.text, aliases, source.standalone);
    if (token)
      (ambiguous.test(source.text) ? unclear : evidence).push({ page: source.page, text: token });
  }
  if (evidence.length && !unclear.length)
    return { status: 'EVIDENCED', reason: 'SOURCE_MATCH', evidence: distinct(evidence) } as const;
  if (unclear.length)
    return {
      status: 'UNCERTAIN',
      reason: 'AMBIGUOUS_SOURCE',
      evidence: distinct([...unclear, ...evidence]),
    } as const;
  return { status: 'NOT_EVIDENCED', reason: 'NO_SOURCE', evidence: [] } as const;
}
const manual = (): Verdict => ({ status: 'UNCERTAIN', reason: 'MANUAL_REQUIREMENT', evidence: [] });

// Count only complete months strictly between the stated boundary months.
const dateRange =
  /\b((?:19|20)\d{2})-(0[1-9]|1[0-2])\s*(?:-|to)\s*((?:19|20)\d{2})-(0[1-9]|1[0-2])\b/i;
type Interval = { start: number; end: number; citation: MatchEvidence };
function duration(
  source: Source[],
  relevant: (line: string) => boolean,
  minimum: number,
  asOfMonth: number,
) {
  let partial = false;
  const intervals: Interval[] = [];
  for (const row of source) {
    if (sensitive.test(row.text) || !relevant(row.text)) continue;
    const matches = [...normalized(row.text).matchAll(new RegExp(dateRange.source, 'gi'))];
    if (matches.length !== 1 || ambiguous.test(row.text)) {
      partial = true;
      continue;
    }
    const [range, sy, sm, ey, em] = matches[0]!;
    const start = Number(sy) * 12 + Number(sm);
    const end = Number(ey) * 12 + Number(em);
    if (end <= start || end > asOfMonth || end - start > 960) {
      partial = true;
      continue;
    }
    intervals.push({ start: start + 1, end, citation: { page: row.page, text: range } });
  }
  intervals.sort((a, b) => a.start - b.start || b.end - a.end);
  let end = 0,
    months = 0;
  const evidence: MatchEvidence[] = [];
  for (const row of intervals) {
    const added = Math.max(0, row.end - Math.max(end, row.start));
    if (added) {
      months += added;
      evidence.push(row.citation);
    }
    end = Math.max(end, row.end);
  }
  const minimumMonths = Math.ceil(minimum * 12);
  if (months >= minimumMonths)
    return {
      status: 'EVIDENCED',
      reason: 'DOCUMENTED_MONTHS',
      months,
      minimumMonths,
      evidence: distinct(evidence),
    } as const;
  if (partial || !intervals.length)
    return {
      status: 'UNCERTAIN',
      reason: 'PARTIAL_DATES',
      months,
      minimumMonths,
      evidence: distinct(evidence),
    } as const;
  return {
    status: 'NOT_EVIDENCED',
    reason: 'INSUFFICIENT_MONTHS',
    months,
    minimumMonths,
    evidence: distinct(evidence),
  } as const;
}

export function matchCandidate(
  job: JobContent,
  resume: ResumeAnalysisResult,
  asOf: Date,
): MatchOutput {
  const requirements: MatchRequirement[] = [];
  function add(
    group: MatchGroup,
    label: string,
    result: Omit<MatchRequirement, 'key' | 'group' | 'label'>,
  ) {
    requirements.push({ key: group + '-' + (requirements.length + 1), group, label, ...result });
  }
  const skillEvidence = [
    ...(resume.skills ?? [])
      .filter((item) => !sensitive.test(item.text))
      .flatMap((item) =>
        ambiguous.test(item.text)
          ? [item]
          : item.text
              .split(/[,;|•]/u)
              .map((text) => ({ ...item, text: text.trim(), standalone: true })),
      ),
    ...(resume.experience ?? []),
    ...(resume.projects ?? []),
  ];
  const knownSkills = new Set<readonly string[]>();
  const seenSkills = new Set<string>();
  for (const group of ['requiredSkills', 'preferredSkills'] as const) {
    for (const [index, raw] of job[group].entries()) {
      if (sensitive.test(raw)) continue;
      const aliases = skillLookup.get(normalized(raw));
      const key = aliases?.[0] ?? normalized(raw);
      if (seenSkills.has(key)) continue;
      seenSkills.add(key);
      if (aliases) {
        knownSkills.add(aliases);
        add(group, aliases[0]!, compare(aliases, skillEvidence));
      } else add(group, 'Skill requirement ' + (index + 1), manual());
    }
  }
  if (job.experience) {
    const minimum = job.experience.minYears;
    if (minimum && knownSkills.size) {
      add(
        'experience',
        'Minimum relevant experience',
        duration(
          resume.experience ?? [],
          (text) => [...knownSkills].some((aliases) => mention(text, aliases) !== undefined),
          minimum,
          asOf.getUTCFullYear() * 12 + asOf.getUTCMonth() + 1,
        ),
      );
    } else if (minimum !== 0 || job.experience.maxYears !== undefined) {
      add('experience', 'Experience requirement', manual());
    }
  }
  const seenQualifications = new Set<string>();
  for (const [index, raw] of job.qualifications.entries()) {
    if (sensitive.test(raw)) continue;
    const aliases = qualificationLookup.get(normalized(raw).replace(qualificationsSuffix, ''));
    const key = aliases?.[0] ?? normalized(raw);
    if (seenQualifications.has(key)) continue;
    seenQualifications.add(key);
    if (aliases)
      add(
        'qualifications',
        aliases[0]!,
        compare(aliases, [...(resume.education ?? []), ...(resume.certifications ?? [])]),
      );
    else add('qualifications', 'Qualification ' + (index + 1), manual());
  }

  const coverage = Object.fromEntries(
    matchGroups.map((group) => [group, { evidenced: 0, notEvidenced: 0, uncertain: 0 }]),
  ) as MatchCoverage;
  for (const row of requirements) {
    const bucket =
      row.status === 'EVIDENCED'
        ? 'evidenced'
        : row.status === 'NOT_EVIDENCED'
          ? 'notEvidenced'
          : 'uncertain';
    coverage[row.group][bucket]++;
  }
  return matchOutput.parse({ coverage, requirements });
}
