import { describe, expect, it } from 'vitest';
import { type JobContent, type ResumeAnalysisResult } from '@talentflow/shared';
import { matchCandidate } from '../src/modules/candidate-match/engine.js';

const job: JobContent = {
  title: 'Engineer',
  department: null,
  summary: null,
  description: null,
  responsibilities: [],
  qualifications: [],
  requiredSkills: [],
  preferredSkills: [],
  employmentType: null,
  workplaceArrangement: null,
  location: null,
  experience: null,
  salary: null,
  openings: null,
};
const resume: ResumeAnalysisResult = {
  headline: null,
  skills: null,
  experience: null,
  education: null,
  certifications: null,
  projects: null,
  summary: null,
};
const evidence = (text: string, page = 1) => ({ text, page });
const asOf = new Date('2026-01-01T00:00:00Z');
describe('Phase 8 matching rules', () => {
  it('normalizes controlled aliases, does not double count, and preserves skill boundaries', () => {
    const result = matchCandidate(
      {
        ...job,
        requiredSkills: ['TypeScript', 'TS', 'Java', 'C', 'C#', 'React'],
        preferredSkills: ['typescript', 'Postgres', 'Docker'],
      },
      {
        ...resume,
        skills: [
          evidence('TS, JavaScript, C++, React Native', 2),
          evidence('PostgreSQL'),
          evidence('Learning Docker'),
        ],
      },
      asOf,
    );
    expect(result.coverage.requiredSkills).toEqual({ evidenced: 1, notEvidenced: 4, uncertain: 0 });
    expect(result.coverage.preferredSkills).toEqual({
      evidenced: 1,
      notEvidenced: 0,
      uncertain: 1,
    });
    expect(result.requirements[0]).toMatchObject({
      label: 'TypeScript',
      evidence: [{ page: 2, text: 'ts' }],
    });
    expect(result.requirements.find((item) => item.label === 'Docker')?.status).toBe('UNCERTAIN');
  });
  it('unions overlapping intervals and ignores unrelated work, future dates and ambiguous ranges', () => {
    const result = matchCandidate(
      { ...job, requiredSkills: ['TypeScript'], experience: { minYears: 3 } },
      {
        ...resume,
        experience: [
          evidence('TypeScript 2020-01 to 2022-01'),
          evidence('TypeScript 2021-06 – 2023-01', 2),
          evidence('TypeScript 2021-06 – 2023-01', 3),
          evidence('Accounting 2010-01 to 2025-12'),
          evidence('TypeScript 2025-01 to 2030-12'),
          evidence('TypeScript 2024 to present'),
        ],
      },
      asOf,
    );
    const duration = result.requirements.find((row) => row.group === 'experience');
    expect(duration).toMatchObject({ status: 'UNCERTAIN', months: 35, minimumMonths: 36 });
    expect(duration?.evidence.map((row) => row.page)).toEqual([1, 2]);
    expect(
      matchCandidate(
        { ...job, requiredSkills: ['TypeScript'], experience: { minYears: 2 } },
        {
          ...resume,
          experience: [evidence('TypeScript 2020-01 to 2023-01')],
        },
        asOf,
      ).coverage.experience.evidenced,
    ).toBe(1);
  });
  it('handles explicit credentials conservatively and excludes protected and personal content', () => {
    const result = matchCandidate(
      {
        ...job,
        requiredSkills: ['Race', 'Python'],
        qualifications: [
          "Bachelor's degree in computer science required",
          'PMP',
          'Leadership in a startup',
          'Age under 30',
          'Christian religion',
        ],
      },
      {
        ...resume,
        skills: [evidence('Python, contact@example.invalid')],
        education: [evidence('BS Computer Science', 2)],
        certifications: [evidence('PMP expired')],
        summary: [evidence('Christian religion, age under 30')],
      },
      asOf,
    );
    expect(result.coverage.qualifications).toEqual({ evidenced: 1, notEvidenced: 0, uncertain: 2 });
    expect(result.coverage.requiredSkills.notEvidenced).toBe(1);
    expect(
      result.requirements.some((item) => item.evidence.some((excerpt) => excerpt.page === 2)),
    ).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(
      /\b(?:age|race|religion|startup)\b|contact@example/i,
    );
  });
});
