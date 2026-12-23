import { useCallback, useMemo, useRef, useState } from 'react';
import { ArrowRight, BriefcaseBusiness, GripVertical, RefreshCw } from 'lucide-react';
import { recruitmentStages, type JobDetail, type RecruitmentStage } from '@talentflow/shared';
import { Feedback } from '../../components/auth-controls';
import { Pages, Read } from '../jobs/read';
import { DateValue, Heading } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import type { HandleError } from '../workspace/state';
import { recruitmentApi, type RecruitmentApi } from './client';
import { pipelineApi, type PipelineApi, type PipelineCard } from './pipeline-client';
import { MoveDialog } from './pipeline-move';
import { stageName, stageOptions } from './pipeline-policy';
import { pipelineNeedsReview, type PipelineOutcome, type PipelineScope } from './pipeline-review';

type Card = { row: PipelineCard; name: string };
type Selection = Card & { target?: RecruitmentStage };
type ColumnProps = {
  api: PipelineApi;
  recruitment: RecruitmentApi;
  job: JobDetail;
  scope: PipelineScope;
  onError: HandleError;
};

export function PipelineBoard({
  job,
  session,
  account,
  onError,
  onWriteError,
}: {
  job: JobDetail;
  session: string;
  account: string;
  onError: HandleError;
  onWriteError: HandleError;
}) {
  const organization = job.organizationId;
  const scope = { account, organization };
  const api = useMemo(() => pipelineApi(organization, session), [organization, session]);
  const recruitment = useMemo(() => recruitmentApi(organization, session), [organization, session]);
  const [revision, refresh] = useState(0);
  const [report, setReport] = useState<PipelineOutcome | null>(null);
  const [selection, choose] = useState<Selection | null>(null);
  const [active, setActive] = useState<RecruitmentStage>('SUBMITTED');
  const [drag, setDrag] = useState<Card | null>(null);
  const [over, setOver] = useState<RecruitmentStage | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [current, data] = await Promise.all([
        recruitment.job(job.id, signal),
        api.board(job.id, { limit: '1' }, signal),
      ]);
      return { job: current, counts: data.counts };
    },
    [api, recruitment, job.id],
  );
  function reload(outcome: PipelineOutcome | null) {
    choose(null);
    setReport(outcome);
    refresh((current) => current + 1);
    requestAnimationFrame(() => heading.current?.focus());
  }
  function showStage(stage: RecruitmentStage) {
    setActive(stage);
    const view = track.current;
    const lane = view?.querySelector(`[data-stage="${stage}"]`);
    if (view && lane && view.scrollWidth > view.clientWidth)
      view.scrollLeft += lane.getBoundingClientRect().left - view.getBoundingClientRect().left;
  }

  return (
    <>
      <WorkspaceLink className="jobs-back" href={recruitment.root + '/jobs/' + job.id}>
        ← Job details
      </WorkspaceLink>
      <Heading title="Recruitment pipeline" description={job.title} headingRef={heading}>
        <button type="button" className="action secondary" onClick={() => reload(null)}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh pipeline
        </button>
      </Heading>
      {report === 'saved' && <Feedback positive>Stage updated.</Feedback>}
      {report === 'conflict' && (
        <Feedback>
          The application or job changed. The pipeline has been reloaded. Review it before trying
          again.
        </Feedback>
      )}
      {report === 'unknown' && (
        <Feedback>
          The move may have been saved. Open the application to review its current stage and history
          before making another change.
        </Feedback>
      )}
      <Read key={revision} load={load} onError={onError} loading="Loading pipeline…">
        {({ job: current, counts }) => (
          <>
            <div className="pipeline-toolbar">
              <div className="pipeline-summary">
                <span>
                  <BriefcaseBusiness size={16} aria-hidden="true" />{' '}
                  {Object.values(counts).reduce((sum, count) => sum + count, 0)} applications
                </span>
                <span>
                  {current.status === 'CLOSED'
                    ? 'Closed · read-only'
                    : current.status === 'PUBLISHED'
                      ? 'Published'
                      : current.status === 'PAUSED'
                        ? 'Paused'
                        : 'Draft'}
                </span>
              </div>
              <label className="form-field pipeline-stage-picker">
                Jump to stage
                <select
                  value={active}
                  onChange={(event) => {
                    const stage = recruitmentStages.find(
                      (item) => item === event.currentTarget.value,
                    );
                    if (stage) showStage(stage);
                  }}
                >
                  {recruitmentStages.map((stage) => (
                    <option key={stage} value={stage}>
                      {stageName[stage]} ({counts[stage]})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div
              className="pipeline-scroll"
              ref={track}
              role="region"
              aria-label="Recruitment stages"
              tabIndex={0}
            >
              <div className="pipeline-lanes">
                {recruitmentStages.map((stage) => {
                  const eligible =
                    !!drag &&
                    stageOptions(drag.row.status, current.status).some(
                      (item) => item.stage === stage,
                    );
                  return (
                    <section
                      key={stage}
                      className="pipeline-lane"
                      data-stage={stage}
                      data-active={stage === active}
                      data-drop={eligible && over === stage}
                      aria-labelledby={'pipeline-' + stage}
                      onDragOver={(event) => {
                        if (!eligible) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        setOver(stage);
                      }}
                      onDrop={(event) => {
                        if (!eligible || !drag) return;
                        event.preventDefault();
                        if (!pipelineNeedsReview(scope, drag.row.id))
                          choose({ ...drag, target: stage });
                        setDrag(null);
                        setOver(null);
                      }}
                    >
                      <div className="pipeline-lane-heading">
                        <h2 id={'pipeline-' + stage}>{stageName[stage]}</h2>
                        <span aria-label={counts[stage] + ' applications'}>{counts[stage]}</span>
                      </div>
                      {counts[stage] ? (
                        <PipelineColumn
                          api={api}
                          recruitment={recruitment}
                          job={current}
                          scope={scope}
                          stage={stage}
                          onError={onError}
                          onMove={choose}
                          onDrag={(card) => {
                            setDrag(card);
                            setOver(null);
                          }}
                        />
                      ) : (
                        <p className="pipeline-empty">No applications</p>
                      )}
                    </section>
                  );
                })}
              </div>
            </div>
            {selection && (
              <MoveDialog
                api={api}
                scope={scope}
                row={selection.row}
                name={selection.name}
                job={current.status}
                {...(selection.target ? { target: selection.target } : {})}
                onClose={() => choose(null)}
                onError={onWriteError}
                onResult={reload}
              />
            )}
          </>
        )}
      </Read>
    </>
  );
}

function PipelineColumn({
  api,
  recruitment,
  job,
  scope,
  stage,
  onError,
  onMove,
  onDrag,
}: ColumnProps & {
  stage: RecruitmentStage;
  onMove: (card: Card) => void;
  onDrag: (card: Card | null) => void;
}) {
  const [stack, setStack] = useState<string[]>([]);
  const pageFocus = useRef<HTMLDivElement>(null);
  const cursor = stack.at(-1);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const result = await api.board(
        job.id,
        { status: stage, limit: '5', ...(cursor ? { cursor } : {}) },
        signal,
      );
      const cards = await Promise.all(
        result.items.map(async (row) => ({
          row,
          name: (await recruitment.candidate(row.candidateId, signal)).fullName,
        })),
      );
      return { cards, nextCursor: result.nextCursor };
    },
    [api, job.id, stage, cursor, recruitment],
  );
  return (
    <div
      className="pipeline-column-body"
      ref={pageFocus}
      tabIndex={-1}
      aria-label={stageName[stage] + ' applications'}
    >
      <Read key={cursor ?? ''} load={load} onError={onError} loading="Loading cards…">
        {({ cards, nextCursor }) => (
          <>
            {cards.map((card) => {
              const reviewing = pipelineNeedsReview(scope, card.row.id);
              const movable = !reviewing && !!stageOptions(stage, job.status).length;
              return (
                <article
                  className="pipeline-card"
                  key={card.row.id}
                  draggable={movable}
                  onDragStart={(event) => {
                    if (!movable) return;
                    event.currentTarget.querySelector('button')?.focus();
                    // Keep identifiers and candidate data out of transferable drag payloads.
                    event.dataTransfer.setData('text/plain', 'Move application');
                    event.dataTransfer.effectAllowed = 'move';
                    onDrag(card);
                  }}
                  onDragEnd={() => onDrag(null)}
                >
                  <div className="pipeline-card-title">
                    <WorkspaceLink href={recruitment.root + '/applications/' + card.row.id}>
                      {card.name}
                    </WorkspaceLink>
                    {movable && <GripVertical aria-hidden="true" size={16} />}
                  </div>
                  <p>
                    {card.row.source === 'PUBLIC' ? 'Careers portal' : 'Manual'} ·{' '}
                    <DateValue value={card.row.submittedAt} />
                  </p>
                  {reviewing && <p className="pipeline-review-label">Outcome needs review</p>}
                  {movable && (
                    <button
                      className="action secondary pipeline-move"
                      type="button"
                      aria-label={'Move ' + card.name}
                      onClick={() => onMove(card)}
                    >
                      Move <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  )}
                </article>
              );
            })}
            {!cards.length && <p className="pipeline-empty">No applications on this page.</p>}
            <Pages
              stack={stack}
              next={nextCursor}
              change={(value) => {
                pageFocus.current?.focus();
                setStack(value);
              }}
            />
          </>
        )}
      </Read>
    </div>
  );
}
