import type { VoiceSession } from '../domain/types';
import type { AppRepository } from '../ports/repository';

/** A backup or cold start can recover content, never a live transport or mic consent.
 * Keep timestamps, attached audio, references and rewards exactly as they were. */
export function archivedCall(session: VoiceSession): VoiceSession {
  return session.status === 'active'
    ? { ...session, status: session.review ? 'reviewed' : 'pending_review' }
    : session;
}

/** Only for native process startup. Other web tabs can still own active calls. */
export async function archiveAbandonedCalls(repository: AppRepository) {
  await repository.runInTransaction(async ({ voiceRepo }) => {
    const active = await voiceRepo.listSessions({ summary: true, status: 'active' });
    for (const { id } of active) {
      const row = await voiceRepo.getSession(id);
      if (row?.status === 'active') await voiceRepo.upsertSession(archivedCall(row));
    }
  });
}
