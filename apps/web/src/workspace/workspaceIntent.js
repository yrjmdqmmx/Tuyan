import { createContext } from 'react';
import { currentTask, currentDraft, currentBranch } from './workspaceState.js';

// Local navigation and async work share the same address. No input, keys or
// transient quote tokens go into history, URLs or the synced workspace.
export function workspaceIntent(state, userId) {
  const task = currentTask(state), draft = currentDraft(state);
  return {userId, taskId:task.id, path:task.path, targetVersion:currentBranch(state).versionId || null,
    draftRevision:draft.revision, mode:draft.mode};
}

export function matchesIntent(intent, state, userId) {
  if (!intent || !state || userId !== intent.userId) return false;
  const task = state.tasks.find(t => t.id === intent.taskId);
  if (!task || task.deleted || task.syncConflict || task.path !== intent.path) return false;
  const next = workspaceIntent({...state,selectedTaskId:task.id},userId);
  return next.mode === intent.mode && next.targetVersion === intent.targetVersion && next.draftRevision === intent.draftRevision;
}

export function quotaProblem(error) {
  return error.status === 402 || ['PLUS_INSUFFICIENT_CREDITS','PLUS_MEMBERSHIP_REQUIRED','PLUS_MEMBERSHIP_EXPIRED',
    'PLUS_CONCURRENCY_LIMIT','PLUS_PERIOD_CHANGED_REVIEW_REQUIRED'].includes(error.code);
}

// The leaderboard is also rendered without an authenticated workspace. In
// that case its ordinary catalog href remains the only destination.
export const HostedTrial = createContext(null);
