import { useCallback, useMemo } from 'react';
import { Feedback } from '../../components/auth-controls';
import { needsCreationReview } from '../jobs/creation-review';
import { Heading } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import { Read } from '../jobs/read';
import { recruitmentApi } from './client';
import {
  CandidateEditor,
  CandidateList,
  CandidateProfile,
  type WorkspaceRecruitment,
} from './candidates';
import { ApplicationDetail, ApplicationList, JobApplications } from './applications';
import type { Organization } from '@talentflow/shared';

type Props = Omit<WorkspaceRecruitment, 'api'> & { org: Organization; session: string };
export function Recruitment({
  org,
  session,
  section,
  route,
  account,
  ...props
}: Props & { section: 'candidates' | 'applications'; route: string; account: string }) {
  const api = useMemo(() => recruitmentApi(org.id, session), [org.id, session]);
  const [id = ''] = route.split('/');
  const readCandidate = useCallback((signal: AbortSignal) => api.candidate(id, signal), [api, id]);
  const readApplication = useCallback(
    (signal: AbortSignal) => api.application(id, signal),
    [api, id],
  );
  const path = api.root + '/' + section;
  if (section === 'candidates') {
    if (route === 'new')
      return <CandidateEditor api={api} account={account} organization={org.id} {...props} />;
    if (!route)
      return (
        <>
          <Heading title="Candidates" description="Find and manage the people in this workspace.">
            <WorkspaceLink className="action primary" href={path + '/new'}>
              Add candidate
            </WorkspaceLink>
          </Heading>
          {needsCreationReview(account, org.id, 'candidate') && (
            <Feedback>
              A previous candidate creation needs review. Open Add candidate to reconcile it.
            </Feedback>
          )}
          <CandidateList api={api} onError={props.onError} />
        </>
      );
    return (
      <>
        <WorkspaceLink className="jobs-back" href={path}>
          ← Candidates
        </WorkspaceLink>
        <Read load={readCandidate} onError={props.onError} loading="Loading candidate…">
          {(record) =>
            route.endsWith('/edit') ? (
              <CandidateEditor
                api={api}
                account={account}
                organization={org.id}
                {...props}
                existing={record}
              />
            ) : (
              <CandidateProfile api={api} onError={props.onError} candidate={record} />
            )
          }
        </Read>
      </>
    );
  }
  return route ? (
    <>
      <WorkspaceLink href={path} className="jobs-back">
        ← Applications
      </WorkspaceLink>
      <Read load={readApplication} onError={props.onError} loading="Loading application…">
        {(record) => (
          <ApplicationDetail
            record={record}
            api={api}
            account={account}
            session={session}
            {...props}
          />
        )}
      </Read>
    </>
  ) : (
    <>
      <Heading title="Applications" description="Review submissions across the workspace." />
      <ApplicationList api={api} onError={props.onError} filters />
    </>
  );
}
export function JobApplicants({
  org,
  session,
  job,
  closed,
  ...props
}: Props & { job: string; closed: boolean }) {
  const api = useMemo(() => recruitmentApi(org.id, session), [org.id, session]);
  return <JobApplications api={api} job={job} closed={closed} {...props} />;
}
