import { useMemo } from 'react';
import type { HandleError } from '../workspace/state';
import type { Navigate } from '../workspace/routes';
import { recruitmentApi } from '../recruitment/client';
import { interviewApi } from './client';
import { InterviewCalendarPage } from './calendar';
import { InterviewDetailPage } from './detail';
import { SchedulePage } from './schedule';

export function InterviewsWorkspace({
  organization,
  session,
  account,
  route,
  onError,
  onWriteError,
  navigate,
}: {
  organization: string;
  session: string;
  account: string;
  route: string;
  onError: HandleError;
  onWriteError: HandleError;
  navigate: Navigate;
}) {
  const api = useMemo(() => interviewApi(organization, session), [organization, session]);
  const recruitment = useMemo(() => recruitmentApi(organization, session), [organization, session]);
  if (!route) return <InterviewCalendarPage api={api} onError={onError} />;
  if (route === 'new' || route.startsWith('new/')) {
    const application = route.split('/')[1];
    return (
      <SchedulePage
        api={api}
        recruitment={recruitment}
        {...(application ? { application } : {})}
        onError={onError}
        onWriteError={onWriteError}
        onSaved={(row) => navigate(api.path + '/' + row.id, true)}
      />
    );
  }
  return (
    <InterviewDetailPage
      api={api}
      recruitment={recruitment}
      account={account}
      id={route}
      onError={onError}
      onWriteError={onWriteError}
    />
  );
}
