import type { Response } from 'express';
import { requestId } from '../middleware/request-context.js';

export function send(res: Response, data: unknown, status = 200) {
  res.status(status).json({ success: true, data, meta: { requestId: requestId(res) } });
}
