import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireTripAccess } from '../middleware/tripAccess.js';
import { getDb } from '../db/database.js';
import { getTripDetail } from '../services/trips.js';
import { removeStoppedExchange } from '../services/copilotMessages.js';
import { streamCopilotResponse } from '../services/claude.js';
import { copilotTripContext } from '../services/copilotTools.js';
import { searchDiscoveryCatalogue } from '../services/copilotGrounding.js';
import { assertAiAllowed } from '../services/aiAccess.js';
import { runTripHealthChecks } from '../services/tripHealth.js';
import {
  createProposal,
  checkProposalOperations,
  proposalContextLine,
  proposalWaitingLine,
  proposalEventLine,
  listResolvedProposalsSince,
  applyProposal,
  rejectProposal,
  listProposalsForTrip,
} from '../services/copilotProposals.js';

const router = Router();

const COPILOT_TABS = new Set(['today', 'plan', 'logistics', 'map', 'discovery']);
const MAX_DISCOVERY_NAME_LENGTH = 160;

// Wave 3 (Plan 15, D4): the model's conversation window and the history endpoint's display
// limit are a single contract — the panel must never show an exchange the model has forgotten.
const COPILOT_MESSAGE_WINDOW = 50;

// D-30-8 (Plan 30): what the model is told about an assistant row that did not end normally. A
// stopped reply is shown as abandoned, not paused, so the model does not resume it unprompted.
const NOTICE_CONTEXT_LINES = {
  stopped: '[The traveller stopped this reply. Treat their next message as a new request; resume only if they ask.]',
  interrupted: '[This reply was cut off by an error before it finished.]',
};
// An assistant row with no text and a notice outside the map above ('empty', 'refused',
// 'truncated') still takes a turn in the conversation, so a blank one is never sent to the model.
const NO_REPLY_CONTEXT_LINE = '[No reply was given to this message.]';

// What the model is shown for an assistant row: the stored reply, then Trippy's record of the
// proposal that reply carried and what became of it (docs/DECISIONS.md "Co-pilot's proposal
// memory"), then the notice line. Tool calls from earlier turns are never replayed, so without the
// record the model cannot know it proposed anything. A proposal-only row (no text, no notice) is
// just the record, never an empty string.
function assistantContextContent(row, tripId) {
  const noticeLine = NOTICE_CONTEXT_LINES[row.notice] ?? (row.content === '' && row.notice ? NO_REPLY_CONTEXT_LINE : null);
  const proposalLine = row.proposal_status
    ? proposalContextLine({
      id: row.proposal_id,
      status: row.proposal_status,
      status_reason: row.proposal_status_reason,
      resolved_at: row.proposal_resolved_at,
      summary: row.proposal_summary,
      operations_json: row.proposal_operations_json,
    }, tripId)
    : null;
  return [row.content, proposalLine, noticeLine].filter(Boolean).join('\n\n');
}

function dropContext(reason) {
  console.warn('[copilot] Dropping invalid message context: %s', reason);
  return null;
}

function resolveClientTimeZone(raw) {
  if (raw == null) return null;
  if (typeof raw === 'string' && raw.length >= 1 && raw.length <= 64) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: raw });
      return raw;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  console.warn('[copilot] Dropping invalid client time zone');
  return null;
}

// The co-pilot learns "now" from the newest user message's Sent line, stamped by the server and
// rendered in the sender's zone. It lives on the message and never in the system prompt: the system
// block is the cached prefix and a date there would break the cache every day. Ruling recorded in
// docs/DECISIONS.md under "Co-pilot's clock".
function sentLine(createdAt, timeZone) {
  const date = new Date(`${String(createdAt).replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `[Sent: ${parts.weekday} ${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}, traveller's local time (${timeZone})]`;
}

function resolveMessageContext(rawContext, tripDetail) {
  if (rawContext == null) return null;
  if (typeof rawContext !== 'object' || Array.isArray(rawContext)) {
    return dropContext('context must be an object');
  }
  if (!COPILOT_TABS.has(rawContext.tab)) {
    return dropContext('unknown tab');
  }

  const resolved = { tab: rawContext.tab };

  if (rawContext.tab === 'discovery') {
    if (typeof rawContext.discoveryName !== 'string') {
      return dropContext('discoveryName must be a string');
    }
    const discoveryName = rawContext.discoveryName.trim();
    if (!discoveryName) return dropContext('discoveryName must not be empty');
    if (discoveryName.length > MAX_DISCOVERY_NAME_LENGTH) {
      return dropContext('discoveryName is too long');
    }
    if (/\p{Cc}|\p{Cf}|\p{Zl}|\p{Zp}/u.test(discoveryName)) {
      return dropContext('discoveryName must be a single line without control characters');
    }
    resolved.discoveryName = discoveryName;
    return resolved;
  }

  if (rawContext.dayId != null) {
    if (typeof rawContext.dayId !== 'string') return dropContext('dayId must be a string');
    const dayIndex = tripDetail.days.findIndex((day) => day.id === rawContext.dayId);
    if (dayIndex === -1) return dropContext('dayId does not belong to trip');
    const day = tripDetail.days[dayIndex];
    resolved.dayId = day.id;
    resolved.dayNumber = dayIndex + 1;
    resolved.dayCity = day.resolvedCity ?? day.city ?? null;
  }

  if (rawContext.stopId != null) {
    if (typeof rawContext.stopId !== 'string') return dropContext('stopId must be a string');
    const stop = tripDetail.days
      .flatMap((day) => day.stops || [])
      .find((candidate) => candidate.id === rawContext.stopId);
    if (!stop) return dropContext('stopId does not belong to trip');
    resolved.stopId = stop.id;
    resolved.stopName = stop.title;
  }

  return resolved;
}

function contextLine(context) {
  if (context.tab === 'discovery') {
    return `[Viewing: Discovery, suggestion "${context.discoveryName}"]`;
  }
  const tabLabel = context.tab[0].toUpperCase() + context.tab.slice(1);
  const parts = [`${tabLabel} tab`];
  if (context.dayNumber) {
    parts.push(`Day ${context.dayNumber}${context.dayCity ? ` (${context.dayCity})` : ''}`);
  }
  if (context.stopName) parts.push(`stop "${context.stopName}"`);
  return `[Viewing: ${parts.join(', ')}]`;
}

function parseStoredContext(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch (error) {
    console.error('[copilot] Could not parse stored message context:', error);
    return null;
  }
}

router.use(requireAuth);

// GET /trips/:tripId/copilot/history
router.get('/:tripId/copilot/history', requireTripAccess, (req, res, next) => {
  try {
    const db = getDb();
    const rows = db.prepare(`
      SELECT id, role, content, context_json, notice, created_at, user_id, author_name FROM (
        SELECT cm.id, cm.role, cm.content, cm.context_json, cm.notice, cm.created_at,
          cm.user_id, cm.rowid AS seq, u.display_name AS author_name
        FROM copilot_messages cm
        LEFT JOIN users u ON u.id = cm.user_id
        WHERE cm.trip_id = ?
        ORDER BY cm.created_at DESC, cm.rowid DESC
        LIMIT ${COPILOT_MESSAGE_WINDOW}
      ) ORDER BY created_at ASC, seq ASC
    `).all(req.params.tripId);

    res.json({
      messages: rows.map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        context: parseStoredContext(r.context_json),
        notice: r.notice ?? null,
        createdAt: r.created_at,
        userId: r.user_id ?? null,
        authorName: r.author_name,
      })),
      // Wave 2: expose recent proposals so the panel can restore a pending preview and render
      // applied/rejected/stale states on the thread after a refresh (Wave 3 consumes this).
      proposals: listProposalsForTrip(req.params.tripId),
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /trips/:tripId/copilot/history — owner-only (Plan 11 D8)
router.delete('/:tripId/copilot/history', requireTripAccess, (req, res, next) => {
  try {
    if (req.trip.owner_id !== req.user.id) {
      throw Object.assign(new Error('Only the trip owner can clear the conversation.'), { status: 403 });
    }
    const db = getDb();
    const info = db.prepare('DELETE FROM copilot_messages WHERE trip_id = ?').run(req.params.tripId);
    res.json({ ok: true, deleted: info.changes });
  } catch (error) {
    next(error);
  }
});

// DELETE /trips/:tripId/copilot/exchanges/:messageId — removes one stopped exchange (Plan 32).
// D-32-3 (Plan 32): the author or the trip owner may remove; Plan 11 D8 (owner-only Clear) is unchanged.
router.delete('/:tripId/copilot/exchanges/:messageId', requireTripAccess, (req, res, next) => {
  try {
    const result = removeStoppedExchange({
      tripId: req.params.tripId,
      userId: req.user.id,
      isOwner: req.trip.owner_id === req.user.id,
      messageId: req.params.messageId,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

// POST /trips/:tripId/copilot — SSE streaming
router.post('/:tripId/copilot', requireTripAccess, async (req, res, next) => {
  const { tripId } = req.params;
  const userId = req.user.id;
  const db = getDb();

  // Validate before any SSE headers are sent
  if (!req.body.message || typeof req.body.message !== 'string') {
    return next(Object.assign(new Error('message is required'), { status: 400 }));
  }

  // Refused before anything is written, so a paused turn leaves no question without a reply.
  try {
    assertAiAllowed(userId);
  } catch (error) {
    return next(error);
  }

  // Load trip detail BEFORE saving user message — if this fails we can return a clean error
  let tripDetail;
  try {
    tripDetail = getTripDetail(tripId, userId);
  } catch (error) {
    return next(error);
  }

  const messageContext = resolveMessageContext(req.body.context, tripDetail);
  const clientTz = resolveClientTimeZone(req.body.timeZone);

  // Now save the user message (trip access confirmed above)
  const userMessage = db.prepare(`
    INSERT INTO copilot_messages (id, trip_id, user_id, role, content, context_json, client_tz, created_at)
    VALUES (lower(hex(randomblob(16))), ?, ?, 'user', ?, ?, ?, datetime('now'))
    RETURNING id
  `).get(tripId, userId, req.body.message, messageContext ? JSON.stringify(messageContext) : null, clientTz);

  // Load the most recent COPILOT_MESSAGE_WINDOW messages for conversation context,
  // re-ordered chronologically. This must match the history endpoint's display limit (Plan 15 D4).
  // rowid breaks same-second created_at ties in insertion order.
  // Each assistant row also carries its proposal (at most one per message by construction; the
  // subselect takes the most recent so a hypothetical second row can never duplicate a message).
  // The status is read here, live: it changes after the turn when the traveller taps Apply/Reject.
  let conversationMessages;
  try {
    const contextRows = db.prepare(`
      SELECT w.role, w.content, w.context_json, w.notice, w.created_at, w.client_tz,
        p.id AS proposal_id, p.status AS proposal_status, p.status_reason AS proposal_status_reason,
        p.resolved_at AS proposal_resolved_at,
        p.summary AS proposal_summary, p.operations_json AS proposal_operations_json
      FROM (
        SELECT id, role, content, context_json, notice, client_tz, created_at, rowid AS seq FROM copilot_messages
        WHERE trip_id = ?
        ORDER BY created_at DESC, rowid DESC
        LIMIT ${COPILOT_MESSAGE_WINDOW}
      ) w
      LEFT JOIN copilot_proposals p ON p.id = (
        SELECT cp.id FROM copilot_proposals cp WHERE cp.message_id = w.id
        ORDER BY cp.created_at DESC, cp.rowid DESC LIMIT 1
      )
      ORDER BY w.created_at ASC, w.seq ASC
    `).all(tripId);

    // Outcome events: each proposal the traveller resolved inside this window is announced at the
    // top of the first traveller message sent at or after the resolution, so the model can tell
    // WHEN they acted. One query for the window, not one per message; a proposal resolved before
    // the window's first row is older than everything the model sees and gets no line. Context
    // only: stored rows are never changed.
    const eventLinesByRow = new Map();
    if (contextRows.length > 0) {
      for (const proposal of listResolvedProposalsSince(tripId, contextRows[0].created_at)) {
        const target = contextRows.find((r) => r.role === 'user' && r.created_at >= proposal.resolved_at);
        if (!target) continue;
        const lines = eventLinesByRow.get(target) ?? [];
        lines.push(proposalEventLine(proposal, tripId));
        eventLinesByRow.set(target, lines);
      }
    }

    // The newest traveller message (the one just saved) also lists the proposals still waiting for
    // them whose reply is inside this window, oldest first. The rows already carry each message's
    // proposal, so no extra query.
    const newestUserRow = contextRows.findLast((r) => r.role === 'user');
    const waitingLine = proposalWaitingLine(
      contextRows.filter((r) => r.proposal_status === 'pending').map((r) => ({
        id: r.proposal_id,
        summary: r.proposal_summary,
        operations_json: r.proposal_operations_json,
      })),
      tripId,
    );

    conversationMessages = contextRows.map((r) => {
      if (r.role === 'assistant') return { role: r.role, content: assistantContextContent(r, tripId) };
      const storedContext = parseStoredContext(r.context_json);
      const prefixLines = [...(eventLinesByRow.get(r) ?? [])];
      if (r === newestUserRow && waitingLine) prefixLines.push(waitingLine);
      const sent = r.client_tz ? sentLine(r.created_at, r.client_tz) : null;
      if (sent) prefixLines.push(sent);
      if (storedContext) prefixLines.push(contextLine(storedContext));
      return {
        role: r.role,
        content: prefixLines.length ? `${prefixLines.join('\n')}\n\n${r.content}` : r.content,
      };
    });
  } catch (error) {
    // Express 4 does not route a rejected async handler to the error middleware; a record that
    // cannot be rendered truthfully (an unknown proposal status) must surface, not hang the request.
    // No turn ran, so the question saved above goes too: a question with no reply row would put
    // two user turns in a row in the next turn's context (D-30-8, Plan 30).
    db.prepare('DELETE FROM copilot_messages WHERE id = ?').run(userMessage.id);
    return next(error);
  }

  // persistTurn — invoked once when the model turn ends, however it ends (D-30-8, Plan 30), before
  // the proposal/done SSE events. Saves exactly one assistant message carrying the turn's notice,
  // and (when the model called the tool) creates the validated + fingerprinted proposal record
  // linked to that message. Returns the proposal SSE payload, or null when there is nothing to
  // propose. The row is inserted only while the question row it answers still exists: Stop
  // followed by Clear conversation (or a clear mid-turn) must not leave an answer with no question.
  // The same guard keeps a removed stopped exchange removed (Plan 32 F-32-2), and reply_to
  // records which question the row answers (D-32-4, Plan 32).
  const persistTurn = async ({ assistantText, operations, notice }) => {
    const msg = db.prepare(`
      INSERT INTO copilot_messages (id, trip_id, user_id, role, content, notice, reply_to, created_at)
      SELECT lower(hex(randomblob(16))), ?, NULL, 'assistant', ?, ?, ?, datetime('now')
      WHERE EXISTS (SELECT 1 FROM copilot_messages WHERE id = ?)
      RETURNING id
    `).get(tripId, assistantText || '', notice ?? null, userMessage.id, userMessage.id);
    if (!msg || !operations) return null;
    const messageId = msg.id;

    const proposal = createProposal({ tripId, userId, messageId, operations });
    return {
      proposalId: proposal.proposalId,
      operations: proposal.operations,
      warnings: proposal.warnings,
      status: proposal.status,
      statusReason: proposal.statusReason,
    };
  };

  // Query tools the agentic loop (claude.js) may call mid-turn — the route owns what each one
  // actually does (DB/catalogue reads) so claude.js stays DB-free, same pattern as persistTurn.
  const toolExecutors = {
    search_discovery_catalogue: (input) => searchDiscoveryCatalogue(tripDetail, input, { actor: userId }),
    check_trip_health: (input) => ({ findings: runTripHealthChecks(tripDetail, input || {}) }),
  };

  // reportTurnMetrics (Plan 15 Wave 2) — invoked once after the model turn completes (success
  // or error) with a durable per-turn telemetry summary. The route owns the write (same pattern
  // as persistTurn) so claude.js stays DB-free. No message text, no user id, no prompt content.
  const reportTurnMetrics = async (summary) => {
    db.prepare(`
      INSERT INTO copilot_turn_metrics (
        trip_id, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens,
        ttfd_ms, total_ms, iterations, query_calls, stop_reason, proposal_ops, error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      tripId, summary.model, summary.inputTokens, summary.outputTokens,
      summary.cacheWriteTokens, summary.cacheReadTokens, summary.ttfdMs, summary.totalMs,
      summary.iterations, summary.queryCalls, summary.stopReason, summary.proposalOps, summary.error,
    );
    // Plan 15 D2: 90-day telemetry retention, pruned opportunistically on write. No cron
    // by design — at this scale a scheduled job is more moving parts than the problem
    // deserves.
    db.prepare(`DELETE FROM copilot_turn_metrics WHERE created_at < datetime('now', '-90 days')`).run();
  };

  // Stream response — SSE headers are set inside streamCopilotResponse. Errors during
  // streaming (and inside persistTurn) are handled there; nothing to persist afterwards.
  try {
    await streamCopilotResponse(userId, conversationMessages, copilotTripContext(tripDetail), res, req, persistTurn, toolExecutors, reportTurnMetrics, {
      messageId: userMessage.id,
      // The model hears whether Trippy accepted a proposal in the same turn (docs/DECISIONS.md
      // "Co-pilot's proposal memory"): the same check createProposal runs, without writing a row.
      checkProposal: (operations) => checkProposalOperations(operations, tripId),
    });
  } catch (error) {
    // Only a call that failed before the stream opened can land here (the gate, the client), and no turn ran:
    // the question goes too (D-30-8, Plan 30). Express 4 does not route a rejected async handler by itself.
    if (!res.headersSent) db.prepare('DELETE FROM copilot_messages WHERE id = ?').run(userMessage.id);
    next(error);
  }
});

// POST /trips/:tripId/copilot/apply — applies a persisted proposal by id (never raw ops)
router.post('/:tripId/copilot/apply', requireTripAccess, async (req, res, next) => {
  try {
    const { tripId } = req.params;
    const userId = req.user.id;
    const { proposalId } = req.body;

    // Wave 2: raw client-authored operations are no longer accepted (fact 2 / D3). The only
    // input is a proposal id the server itself created and validated.
    if (!proposalId || typeof proposalId !== 'string') {
      throw Object.assign(new Error('proposalId is required'), { status: 400 });
    }

    await applyProposal({ tripId, userId, proposalId });

    const updatedDetail = getTripDetail(tripId, userId);
    res.json({ trip: updatedDetail, proposalId, status: 'applied' });
  } catch (error) {
    next(error);
  }
});

// POST /trips/:tripId/copilot/proposals/:id/reject — records an explicit rejection
router.post('/:tripId/copilot/proposals/:id/reject', requireTripAccess, (req, res, next) => {
  try {
    const { tripId, id } = req.params;
    rejectProposal({ tripId, userId: req.user.id, proposalId: id });
    res.json({ ok: true, proposalId: id, status: 'rejected' });
  } catch (error) {
    next(error);
  }
});

export default router;
