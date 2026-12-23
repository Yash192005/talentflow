import type { RequestHandler } from 'express';

export function httpMetrics() {
  const counts = [0, 0, 0, 0, 0, 0];
  let active = 0;
  const observe: RequestHandler = (_req, res, next) => {
    active++;
    res.once('close', () => {
      active--;
      if (res.writableFinished) {
        const group = Math.floor(res.statusCode / 100);
        if (group >= 1 && group <= 5) counts[group] = counts[group]! + 1;
      }
    });
    next();
  };
  const read: RequestHandler = (req, res) => {
    if (
      !['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(req.socket.remoteAddress ?? '') ||
      req.get('X-Forwarded-Proto')
    ) {
      res.sendStatus(404);
      return;
    }
    const lines = counts
      .slice(1)
      .map(
        (count, index) =>
          'talentflow_http_responses_total{status_class="' + (index + 1) + 'xx"} ' + count,
      );
    res
      .set('Cache-Control', 'no-store')
      .type('text/plain')
      .send(
        '# TYPE talentflow_http_responses_total counter\n' +
          lines.join('\n') +
          '\n# TYPE talentflow_http_in_flight gauge\ntalentflow_http_in_flight ' +
          active +
          '\n',
      );
  };
  return { observe, read };
}
