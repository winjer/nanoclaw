/**
 * Helper to restart all running containers for an agent group.
 *
 * Writes an on_wake message to each session, kills the container, then
 * wakes a fresh container via the onExit callback — race-free.
 *
 * When `options.resetSessions` is set, clears per-session provider state
 * (continuation ids + opencode-xdg/) for ALL sessions in the group before
 * respawning. Stopped sessions are cleared immediately (no writer race);
 * running sessions are cleared in the onExit callback after the container
 * exits, before wakeContainer spawns the next.
 */
import { isContainerRunning, killContainer, wakeContainer } from './container-runner.js';
import { countDueMessages } from './db/session-db.js';
import { getSession, getSessionsByAgentGroup } from './db/sessions.js';
import { log } from './log.js';
import { clearSessionState, openInboundDb, writeSessionMessage } from './session-manager.js';

export function restartAgentGroupContainers(
  agentGroupId: string,
  reason: string,
  wakeMessage?: string,
  options?: { resetSessions?: boolean },
): number {
  const resetSessions = !!options?.resetSessions;
  const allSessions = resetSessions ? getSessionsByAgentGroup(agentGroupId) : [];
  const runningSessions = allSessions.length
    ? allSessions.filter((s) => s.status === 'active' && isContainerRunning(s.id))
    : getSessionsByAgentGroup(agentGroupId).filter(
        (s) => s.status === 'active' && isContainerRunning(s.id),
      );

  // Clear stopped sessions immediately — no container is writing to them.
  if (resetSessions) {
    const runningIds = new Set(runningSessions.map((s) => s.id));
    for (const session of allSessions) {
      if (!runningIds.has(session.id)) {
        clearSessionState(agentGroupId, session.id);
      }
    }
  }

  for (const session of runningSessions) {
    if (wakeMessage) {
      writeSessionMessage(agentGroupId, session.id, {
        id: `restart-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: 'chat',
        timestamp: new Date().toISOString(),
        platformId: agentGroupId,
        channelType: 'agent',
        threadId: null,
        content: JSON.stringify({
          text: wakeMessage,
          sender: 'system',
          senderId: 'system',
        }),
        onWake: 1,
      });
    }
    // Always respawn after the kill when there is anything to process: an
    // explicit wake message, or in-flight messages the dying container had
    // claimed. Without this, a provider switch mid-conversation leaves the
    // claimed messages dark until the next inbound or a slow sweep backoff.
    const hasPending = countDueMessages(openInboundDb(session.agent_group_id, session.id)) > 0;
    const shouldReset = resetSessions;
    killContainer(
      session.id,
      reason,
      wakeMessage || hasPending || shouldReset
        ? () => {
            if (shouldReset) clearSessionState(agentGroupId, session.id);
            if (wakeMessage || hasPending) {
              const s = getSession(session.id);
              if (s) wakeContainer(s);
            }
          }
        : undefined,
    );
  }

  if (runningSessions.length > 0) {
    log.info('Restarting agent group containers', { agentGroupId, reason, count: runningSessions.length });
  }
  return runningSessions.length;
}
