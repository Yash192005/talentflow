import { z } from 'zod';
export * from './organizations.js';
export * from './jobs.js';
export * from './candidates.js';
export * from './pipeline.js';
export * from './resume-analysis.js';
export * from './candidate-match.js';
export * from './interviews.js';
export * from './civil-time.js';
export * from './analytics.js';

const metadataSchema = z.object({ requestId: z.string().uuid() });

export const healthResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ status: z.literal('alive'), uptimeSeconds: z.number().nonnegative() }),
  meta: metadataSchema,
});

export const readinessResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({
      status: z.enum(['ready', 'not_ready']),
      dependencies: z.object({
        mongodb: z.enum(['connected', 'unavailable']),
        privateResumes: z.enum(['connected', 'unavailable']).optional(),
      }),
    }),
    meta: metadataSchema,
  })
  .refine(
    ({ data }) =>
      (data.status === 'ready') ===
      (data.dependencies.mongodb === 'connected' &&
        data.dependencies.privateResumes !== 'unavailable'),
    {
      message: 'Readiness must match dependency state',
    },
  );

export const errorResponseSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string(), message: z.string() }),
  meta: metadataSchema,
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
