import { useId, useRef, useState } from 'react';
import { stageTransitionInput, type JobStatus, type RecruitmentStage } from '@talentflow/shared';
import { Confirm } from '../workspace/controls';
import { useWrite, type HandleError } from '../workspace/state';
import type { PipelineApi, PipelineCard } from './pipeline-client';
import { stageName, stageOptions } from './pipeline-policy';
import {
  pipelineFailure,
  pipelineNeedsReview,
  setPipelineReview,
  type PipelineOutcome,
  type PipelineScope,
} from './pipeline-review';

export function MoveDialog({
  api,
  scope,
  row,
  job,
  name,
  target,
  onClose,
  onResult,
  onError,
}: {
  api: PipelineApi;
  scope: PipelineScope;
  row: PipelineCard;
  job: JobStatus;
  name: string;
  target?: RecruitmentStage;
  onClose: () => void;
  onResult: (outcome: PipelineOutcome) => void;
  onError: HandleError;
}) {
  const options = stageOptions(row.status, job);
  const [value, setValue] = useState<RecruitmentStage | ''>(target ?? '');
  const [reason, setReason] = useState('');
  const [issue, setIssue] = useState('');
  const errorId = useId();
  const [invalid, setInvalid] = useState<'stage' | 'reason' | null>(null);
  const select = useRef<HTMLSelectElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const option = options.find((item) => item.stage === value);
  const mutation = useWrite((error) => {
    const result = pipelineFailure(error);
    if (result !== 'unknown') setPipelineReview(scope, row.id, false);
    if (result === 'error') return onError(error);
    onResult(result);
    return '';
  });

  function submit() {
    if (mutation.busy || pipelineNeedsReview(scope, row.id)) return;
    const text = reason.trim();
    const input = stageTransitionInput.safeParse({
      status: value,
      version: row.version,
      ...(text ? { reason: text } : {}),
    });
    if (!option) {
      setIssue('Choose an available destination.');
      setInvalid('stage');
      select.current?.focus();
      return;
    }
    if (!input.success || (option.reasonRequired && !text)) {
      setIssue(
        !text
          ? 'Enter a reason for this move.'
          : 'Use up to 500 characters of plain text without angle brackets.',
      );
      setInvalid('reason');
      textarea.current?.focus();
      return;
    }
    setIssue('');
    setInvalid(null);
    setPipelineReview(scope, row.id, true);
    void mutation.run(
      (signal) => api.move(row.id, input.data, signal),
      () => {
        setPipelineReview(scope, row.id, false);
        onResult('saved');
      },
    );
  }

  return (
    <Confirm
      title="Move application"
      description={name + ' is in ' + stageName[row.status] + '.'}
      action="Confirm move"
      busy={mutation.busy}
      error={mutation.error}
      onClose={onClose}
      onConfirm={submit}
    >
      <div className="workspace-stack pipeline-dialog-fields">
        <label className="form-field">
          Move to
          <select
            ref={select}
            value={value}
            disabled={mutation.busy}
            aria-invalid={invalid === 'stage'}
            aria-describedby={invalid === 'stage' ? errorId : undefined}
            onChange={(event) => {
              const next = options.find((item) => item.stage === event.currentTarget.value);
              setValue(next?.stage ?? '');
              setIssue('');
              setInvalid(null);
            }}
          >
            <option value="">Select a stage</option>
            {options.map((item) => (
              <option key={item.stage} value={item.stage}>
                {stageName[item.stage]}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          {option?.reasonRequired ? 'Reason (required)' : 'Reason (optional)'}
          <textarea
            ref={textarea}
            value={reason}
            rows={3}
            maxLength={500}
            disabled={mutation.busy}
            aria-invalid={invalid === 'reason'}
            aria-required={option?.reasonRequired ?? false}
            aria-describedby={invalid === 'reason' ? errorId : undefined}
            onChange={(event) => {
              setReason(event.currentTarget.value);
              setIssue('');
              setInvalid(null);
            }}
          />
        </label>
        {issue && (
          <p role="alert" className="field-error" id={errorId}>
            {issue}
          </p>
        )}
        {option && ['HIRED', 'REJECTED', 'WITHDRAWN'].includes(option.stage) && (
          <p>This stage is final. The application will be read-only.</p>
        )}
      </div>
    </Confirm>
  );
}
