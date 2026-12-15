import { describe, expect, it } from 'vitest'

import type { RunState } from '../types'
import {
  chatReducer,
  createInitialChatState as createRawInitialChatState,
  restoreChatState,
  type ChatAction,
  type ChatState,
} from './stateMachine'

function initialState(): ChatState {
  return chatReducer(createRawInitialChatState(), { type: 'CONFIG_LOADED', ideaMaxChars: 10000 })
}

function run(state: ChatState, ...actions: ChatAction[]): ChatState {
  return actions.reduce((current, action) => chatReducer(current, action), state)
}

function atEvidence(): ChatState {
  return run(
    initialState(),
    { type: 'SUBMIT_TEXT', text: 'A dependency-aware project tracker' },
    { type: 'SUBMIT_TEXT', text: 'Startup engineering managers' },
    { type: 'RUN_CREATED', runId: 'run-1' },
  )
}

function atReview(): ChatState {
  return run(
    atEvidence(),
    { type: 'SELECT_SAMPLE' },
    { type: 'EVIDENCE_ADDED', title: 'Sample Customer Feedback', charCount: 1200, piiMasked: 0 },
    { type: 'REVIEW' },
  )
}

function atCheckpoint1(): ChatState {
  return run(atReview(), { type: 'CONFIRM_START' }, { type: 'MINING_DONE', painPoints: 3, dropped: 0, clusters: 2 })
}

function atCheckpoint2(): ChatState {
  return run(atCheckpoint1(), { type: 'CLUSTER_CONTINUE' }, { type: 'ASSUMPTIONS_DONE', assumptions: 2 })
}

function completed(): ChatState {
  return run(atCheckpoint2(), { type: 'ASSUMPTION_CONTINUE' }, { type: 'BRIEF_DONE' })
}

describe('chat state machine', () => {
  it('starts by greeting and asking for the idea', () => {
    const state = initialState()
    expect(state.phase).toBe('askIdea')
    expect(state.messages).toHaveLength(1)
    expect(state.messages[0].role).toBe('assistant')
    expect(state.messages[0].text.toLowerCase()).toContain('startup idea')
  })

  it('walks through every step to the completed brief', () => {
    const evidence = atEvidence()
    expect(evidence.phase).toBe('askEvidence')
    expect(evidence.runId).toBe('run-1')

    const review = atReview()
    expect(review.phase).toBe('review')
    expect(review.messages.at(-1)?.text).toContain('Start mining?')

    const mining = chatReducer(review, { type: 'CONFIRM_START' })
    expect(mining.phase).toBe('mining')
    expect(mining.pendingOperation).toBe('mine')

    const checkpoint1 = chatReducer(mining, {
      type: 'MINING_DONE',
      painPoints: 3,
      dropped: 1,
      clusters: 2,
    })
    expect(checkpoint1.phase).toBe('checkpoint1')
    expect(checkpoint1.messages.at(-1)?.text).toContain('3 verified pain points')

    const generating = chatReducer(checkpoint1, { type: 'CLUSTER_CONTINUE' })
    expect(generating.phase).toBe('generatingAssumptions')
    expect(generating.pendingOperation).toBe('assumptions')

    const checkpoint2 = chatReducer(generating, { type: 'ASSUMPTIONS_DONE', assumptions: 2 })
    expect(checkpoint2.phase).toBe('checkpoint2')

    const briefing = chatReducer(checkpoint2, { type: 'ASSUMPTION_CONTINUE' })
    expect(briefing.phase).toBe('generatingBrief')
    expect(briefing.pendingOperation).toBe('brief')

    const done = chatReducer(briefing, { type: 'BRIEF_DONE' })
    expect(done.phase).toBe('completed')
    expect(done.pendingOperation).toBeNull()
    expect(done.messages.at(-1)?.text).toContain('validation brief is ready')
  })

  it('transitions to creatingRun when the customer is submitted', () => {
    const state = run(
      initialState(),
      { type: 'SUBMIT_TEXT', text: 'Idea' },
      { type: 'SUBMIT_TEXT', text: 'Customer' },
    )
    expect(state.phase).toBe('creatingRun')
    expect(state.pendingOperation).toBe('createRun')

    const ready = chatReducer(state, { type: 'RUN_CREATED', runId: 'abc' })
    expect(ready.phase).toBe('askEvidence')
    expect(ready.messages.at(-1)?.text).toContain('add evidence')
  })

  it('rejects invalid idea input and stays on the same step', () => {
    const state = chatReducer(initialState(), { type: 'SUBMIT_TEXT', text: '   ' })
    expect(state.phase).toBe('askIdea')
    expect(state.lastInputError).toContain('describe your startup idea')
    expect(state.messages.at(-1)?.tone).toBe('error')
  })

  it('rejects an overlong idea at the configured 10,000 limit and overlong customer', () => {
    const tooLongIdea = chatReducer(initialState(), { type: 'SUBMIT_TEXT', text: 'x'.repeat(10001) })
    expect(tooLongIdea.phase).toBe('askIdea')
    expect(tooLongIdea.lastInputError).toContain('10,000')
    expect(tooLongIdea.messages.filter((message) => message.tone === 'error')).toHaveLength(1)

    const exactLimit = chatReducer(initialState(), { type: 'SUBMIT_TEXT', text: 'x'.repeat(10000) })
    expect(exactLimit.phase).toBe('askCustomer')
    expect(exactLimit.idea).toHaveLength(10000)

    const atCustomer = run(initialState(), { type: 'SUBMIT_TEXT', text: 'Idea' })
    const tooLongCustomer = chatReducer(atCustomer, { type: 'SUBMIT_TEXT', text: 'y'.repeat(201) })
    expect(tooLongCustomer.phase).toBe('askCustomer')
    expect(tooLongCustomer.lastInputError).toContain('200')
  })

  it('deduplicates consecutive identical validation errors so one send shows one error', () => {
    const first = chatReducer(initialState(), { type: 'SUBMIT_TEXT', text: 'x'.repeat(10001) })
    const second = chatReducer(first, { type: 'SUBMIT_TEXT', text: 'x'.repeat(10001) })
    expect(second.messages.filter((message) => message.tone === 'error')).toHaveLength(1)
  })

  it('rejects blank evidence, blank paste and review with no evidence', () => {
    const evidence = atEvidence()
    const blank = chatReducer(evidence, { type: 'SUBMIT_EVIDENCE_TEXT', text: '   ' })
    expect(blank.phase).toBe('askEvidence')
    expect(blank.lastInputError).toContain('Paste some evidence')

    const emptyReview = chatReducer(evidence, { type: 'REVIEW' })
    expect(emptyReview.phase).toBe('askEvidence')
    expect(emptyReview.lastInputError).toContain('at least one evidence source')

    const pasted = chatReducer(evidence, { type: 'SUBMIT_EVIDENCE_TEXT', text: 'Customers say onboarding is slow.' })
    expect(pasted.pendingOperation).toBe('addEvidence')
    expect(pasted.messages.at(-1)?.role).toBe('user')
  })

  it('tracks sample, pasted and attached evidence and acknowledges each', () => {
    const evidence = atEvidence()
    const sample = chatReducer(evidence, { type: 'SELECT_SAMPLE' })
    expect(sample.pendingOperation).toBe('sampleEvidence')

    const addedSample = chatReducer(sample, {
      type: 'EVIDENCE_ADDED',
      title: 'Sample Customer Feedback',
      charCount: 1200,
      piiMasked: 2,
      injectionWarning: true,
    })
    expect(addedSample.evidenceCount).toBe(1)
    expect(addedSample.sampleSelected).toBe(true)
    expect(addedSample.messages.at(-1)?.text).toContain('2 PII items masked')
    expect(addedSample.messages.at(-1)?.text).toContain('injection-like text flagged')

    const attached = chatReducer(addedSample, { type: 'FILE_SUBMITTED', filename: 'notes.md' })
    expect(attached.pendingOperation).toBe('uploadEvidence')
    const withFile = chatReducer(attached, { type: 'EVIDENCE_ADDED', title: 'notes.md', charCount: 400 })
    expect(withFile.evidenceCount).toBe(2)
    expect(withFile.evidenceTitles).toEqual(['Sample Customer Feedback', 'notes.md'])
  })

  it('blocks review while an upload is pending', () => {
    const pending = chatReducer(atEvidence(), { type: 'SELECT_SAMPLE' })
    const blocked = chatReducer(pending, { type: 'REVIEW' })
    expect(blocked.phase).toBe('askEvidence')
    expect(blocked.lastInputError).toContain('Wait for that upload')
  })

  it('edits the idea and returns straight to the review summary', () => {
    const review = atReview()
    const editing = chatReducer(review, { type: 'EDIT_FIELD', field: 'idea' })
    expect(editing.phase).toBe('askIdea')
    expect(editing.editingField).toBe('idea')

    const updated = chatReducer(editing, { type: 'SUBMIT_TEXT', text: 'A simpler project tracker' })
    expect(updated.phase).toBe('review')
    expect(updated.idea).toBe('A simpler project tracker')
    expect(updated.editingField).toBeNull()
    expect(updated.messages.at(-1)?.text).toContain('A simpler project tracker')
    expect(updated.messages.at(-1)?.text).toContain('Start mining?')
  })

  it('edits the customer and evidence and returns to review', () => {
    const editingCustomer = chatReducer(atReview(), { type: 'EDIT_FIELD', field: 'customer' })
    expect(editingCustomer.phase).toBe('askCustomer')
    const updatedCustomer = chatReducer(editingCustomer, { type: 'SUBMIT_TEXT', text: 'Indie founders' })
    expect(updatedCustomer.phase).toBe('review')
    expect(updatedCustomer.targetCustomer).toBe('Indie founders')

    const editingEvidence = chatReducer(atReview(), { type: 'EDIT_FIELD', field: 'evidence' })
    expect(editingEvidence.phase).toBe('askEvidence')
    const back = chatReducer(editingEvidence, { type: 'REVIEW' })
    expect(back.phase).toBe('review')
    expect(back.evidenceCount).toBe(1)
  })

  it('does not allow review edit, confirm, continue or brief transitions from the wrong step', () => {
    expect(chatReducer(initialState(), { type: 'EDIT_FIELD', field: 'idea' }).phase).toBe('askIdea')
    expect(chatReducer(initialState(), { type: 'CONFIRM_START' }).phase).toBe('askIdea')
    expect(chatReducer(atReview(), { type: 'CLUSTER_CONTINUE' }).phase).toBe('review')
    expect(chatReducer(atCheckpoint1(), { type: 'ASSUMPTIONS_DONE' }).phase).toBe('checkpoint1')
    expect(chatReducer(atCheckpoint2(), { type: 'BRIEF_DONE' }).phase).toBe('checkpoint2')
  })

  it('handles errors, captures retry context and retries the failed step', () => {
    const mining = chatReducer(atReview(), { type: 'CONFIRM_START' })
    const failed = chatReducer(mining, {
      type: 'ERROR',
      message: 'Free models are busy. Retrying in 12s.',
      code: 'rate_limited',
      retryAfterSeconds: 12,
    })
    expect(failed.phase).toBe('error')
    expect(failed.error?.retryPhase).toBe('mining')
    expect(failed.error?.retryOperation).toBe('mine')
    expect(failed.error?.code).toBe('rate_limited')
    expect(failed.messages.at(-1)?.tone).toBe('error')

    const retried = chatReducer(failed, { type: 'RETRY' })
    expect(retried.phase).toBe('mining')
    expect(retried.error).toBeNull()
    expect(retried.pendingOperation).toBe('mine')
    expect(retried.messages.at(-1)?.text).toContain('Retrying')
  })

  it('handles an error while creating a run and retries without losing answers', () => {
    const creating = run(
      initialState(),
      { type: 'SUBMIT_TEXT', text: 'Idea' },
      { type: 'SUBMIT_TEXT', text: 'Customer' },
    )
    const failed = chatReducer(creating, { type: 'ERROR', message: 'offline', code: 'offline' })
    expect(failed.phase).toBe('error')
    expect(failed.error?.retryPhase).toBe('creatingRun')
    expect(failed.idea).toBe('Idea')
    expect(failed.targetCustomer).toBe('Customer')
    expect(chatReducer(failed, { type: 'RETRY' }).phase).toBe('creatingRun')
  })

  it('ignores RETRY when there is no error', () => {
    const state = initialState()
    expect(chatReducer(state, { type: 'RETRY' })).toBe(state)
  })

  it('resets to the initial conversation', () => {
    const reset = chatReducer(completed(), { type: 'RESET' })
    expect(reset.phase).toBe('askIdea')
    expect(reset.idea).toBe('')
    expect(reset.messages).toHaveLength(1)
  })

  it('restores the thread and phase from server state', () => {
    const baseState: RunState = {
      run: {
        id: 'run-42',
        idea: { text: 'My idea', target_customer: 'Founders' },
        status: 'checkpoint_1',
        created_at: '2026-01-01T00:00:00Z',
        mode: 'sample',
      },
      evidence: [
        {
          source: {
            id: 's1',
            kind: 'sample',
            title: 'Sample Customer Feedback',
            url: null,
            created_at: '2026-01-01T00:00:00Z',
          },
          chunks: [],
          meta: { char_count: 1234, chunks: 1, pii_masked: 1, injection_warning: false },
        },
      ],
      pipeline: {
        pain_points: [],
        dropped: [],
        clusters: [
          {
            id: 'c1',
            label: 'Pricing',
            summary: '1 pain point',
            pain_point_ids: [],
            size: 1,
            avg_severity: 3,
            source_count: 1,
            status: 'pending',
            merged_into: null,
            human_note: null,
          },
        ],
        assumptions: [],
        brief: null,
        counter_arguments: {},
        risks: [],
      },
      progress: [{ id: 'e1', stage: 'read', message: 'Read 1 chunk.', timestamp: 't' }],
      decisions: [],
      ai_usage: [],
    }

    const restored = restoreChatState(baseState)
    expect(restored.runId).toBe('run-42')
    expect(restored.phase).toBe('checkpoint1')
    expect(restored.idea).toBe('My idea')
    expect(restored.targetCustomer).toBe('Founders')
    expect(restored.messages.some((m) => m.text === 'My idea')).toBe(true)
    expect(restored.messages.some((m) => m.text.includes('Sample Customer Feedback'))).toBe(true)
    expect(restored.messages.some((m) => m.text.includes('Read 1 chunk'))).toBe(true)

    const restoredCompleted = restoreChatState({
      ...baseState,
      run: { ...baseState.run, status: 'completed' },
      pipeline: {
        ...baseState.pipeline,
        assumptions: [],
        brief: { markdown: '# Brief', generated_at: 't' },
      },
    })
    expect(restoredCompleted.phase).toBe('completed')
  })

  it('offers Use as idea / Add as evidence when idea exceeds 2,000 characters', () => {
    const longText = 'Customer feedback note. '.repeat(100)
    expect(longText.length).toBeGreaterThan(2000)

    const asked = chatReducer(initialState(), { type: 'SUBMIT_TEXT', text: longText })
    expect(asked.phase).toBe('askCustomer')
    expect(asked.offerIdeaOrEvidence).toBe(true)

    const kept = chatReducer(asked, { type: 'USE_AS_IDEA' })
    expect(kept.phase).toBe('askCustomer')
    expect(kept.offerIdeaOrEvidence).toBe(false)
    expect(kept.idea).toBe(longText)

    const moved = chatReducer(asked, { type: 'ADD_LONG_IDEA_AS_EVIDENCE' })
    expect(moved.phase).toBe('askIdea')
    expect(moved.offerIdeaOrEvidence).toBe(false)
    expect(moved.idea).toBe('')
    expect(moved.pendingEvidenceTexts).toEqual([longText])
  })
})
