import { createHash } from 'node:crypto';
import { organizationIdSchema, publicIdSchema } from '@talentflow/shared';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';

const cursorPayload = z.strictObject({
  scope: z.string().length(64),
  key: z.string().min(1).max(360),
  tie: z.string(),
});
type Position = { key: Date | string; tie: string };

export function jobPage(fields: {
  sort: 'createdAt' | 'titleKey' | 'publishedAt' | 'submittedAt' | 'joinedAt' | 'startAt' | 'at';
  tie: '_id' | 'publicId';
  order: 'asc' | 'desc';
  scope: readonly (string | undefined)[];
  limit: number;
  cursor?: string | undefined;
}) {
  const { sort, tie, order, limit } = fields;
  const scope = createHash('sha256')
    .update(JSON.stringify([sort, tie, order, ...fields.scope]))
    .digest('hex');
  const direction = order === 'asc' ? 1 : -1;
  const operator = order === 'asc' ? '$gt' : '$lt';
  let position: Position | undefined;
  if (fields.cursor) {
    try {
      const decoded = cursorPayload.parse(
        JSON.parse(Buffer.from(fields.cursor, 'base64url').toString('utf8')),
      );
      if (decoded.scope !== scope) throw new Error('Cursor scope mismatch');
      const id = (tie === '_id' ? organizationIdSchema : publicIdSchema).parse(decoded.tie);
      const key = sort === 'titleKey' ? decoded.key : new Date(z.iso.datetime().parse(decoded.key));
      position = { key, tie: id };
    } catch {
      throw new AppError(400, 'INVALID_JOB_CURSOR', 'Job cursor does not match this list.');
    }
  }
  return {
    position,
    condition: position
      ? {
          $or: [
            { [sort]: { [operator]: position.key } },
            { [sort]: position.key, [tie]: { [operator]: position.tie } },
          ],
        }
      : {},
    sort: { [sort]: direction, [tie]: direction } as Record<string, 1 | -1>,
    size: limit + 1,
    result<T, R>(rows: T[], locate: (row: T) => Position, project: (row: T) => R) {
      const items = rows.slice(0, limit);
      const last = rows.length > limit ? locate(items[limit - 1]!) : null;
      return {
        items: items.map(project),
        nextCursor: last
          ? Buffer.from(JSON.stringify({ scope, ...last })).toString('base64url')
          : null,
      };
    },
  };
}
