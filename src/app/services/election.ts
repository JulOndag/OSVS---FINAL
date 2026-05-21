import { Injectable, inject } from '@angular/core';
import {
  Firestore,
  collection,
  collectionData,
  doc,
  updateDoc,
  deleteDoc,
  query,
  where,
  getDocs,
  getDoc,
  addDoc,
} from '@angular/fire/firestore';
import { Observable, from, forkJoin, of } from 'rxjs';
import { map, switchMap, take } from 'rxjs/operators';

// ── Interfaces ────────────────────────────────────────────────
export interface Candidate {
  electionId?: string;
  id: string;
  name: string;
  position: string;
  party: string;
  photo: string;
  votes: number;
  bio: string;
  course?: string;
  year?: string;
  status?: 'pending' | 'approved' | 'disqualified';
  requirements?: {
    enrollment: boolean;
    goodMoral: boolean;
    residency: boolean;
    coc: boolean;
    noViolations: boolean;
    noFailingGrades: boolean;
  };
}

export interface Voter {
  id: string;
  studentId: string;
  name: string;
  course: string;
  year: string;
  hasVoted: boolean;
  verifiedAt: string | null;
  photo?: string | null;
}

export interface Election {
  phase?: string;
  title?: any;
  id: string;
  name: string;
  description: string;
  startDate: string;
  endDate: string;
  totalPositions: number;
  totalVoters: number;
  voted: number;
  status: 'upcoming' | 'active' | 'completed';
  positions?: string[];
  createdBy?: string;
  createdAt?: string;
  auditStatus?: 'pending' | 'clean' | 'flagged';
  auditNote?: string;
  certifiedAt?: string;
}

export interface Application {
  id: string;
  studentId: string;
  studentName: string;
  name: string;
  course: string;
  year: string;
  age?: number | null;
  position: string;
  party: string;
  bio: string;
  awards: string;
  photo: string;
  photoUrl?: string;
  supportingDoc: string;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: string;
  electionId: string;
  requirements?: {
    enrollment: boolean;
    goodMoral: boolean;
    residency: boolean;
    coc: boolean;
    noViolations: boolean;
    noFailingGrades: boolean;
  };
}

export interface VoteRecord {
  id: string;
  studentId: string;
  electionId: string;
  votes: { [position: string]: string };
  submittedAt: string;
}

export interface AuditLog {
  id?: string;
  action: string;
  performedBy: string;
  details: string;
  targetId?: string;
  createdAt: string;
}

// ── Service ───────────────────────────────────────────────────
@Injectable({ providedIn: 'root' })
export class ElectionService {
  private fs = inject(Firestore);

  // ── Private helpers ──────────────────────────────────────────

  private col(name: string) {
    return collection(this.fs, name);
  }
  private ref(name: string, id: string) {
    return doc(this.fs, name, id);
  }

  /**
   * LIVE stream — emits on every Firestore change.
   * Subscribe once, keep alive, unsubscribe onDestroy.
   */
  private list<T>(name: string): Observable<T[]> {
    return collectionData(this.col(name), { idField: 'id' }) as Observable<T[]>;
  }

  /**
   * LIVE filtered stream — same rules as list().
   */
  private listWhere<T>(name: string, field: string, value: string): Observable<T[]> {
    return collectionData(query(this.col(name), where(field, '==', value)), {
      idField: 'id',
    }) as Observable<T[]>;
  }

  /**
   * ONE-TIME fetch — completes immediately after one emission.
   * Safe to call inside callbacks, after saves, inside forkJoin.
   */
  private fetch<T>(name: string): Observable<T[]> {
    return from(
      getDocs(this.col(name)).then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }) as T)),
    );
  }

  /**
   * ONE-TIME filtered fetch — same rules as fetch().
   */
  private findWhere<T>(name: string, field: string, value: string): Observable<T[]> {
    return from(
      getDocs(query(this.col(name), where(field, '==', value))).then((s) =>
        s.docs.map((d) => ({ id: d.id, ...d.data() }) as T),
      ),
    );
  }

  private add<T>(name: string, data: any): Observable<T> {
    return from(addDoc(this.col(name), data)).pipe(map((r) => ({ id: r.id, ...data }) as T));
  }

  private update<T>(name: string, item: any): Observable<T> {
    const { id, ...data } = item;
    return from(updateDoc(this.ref(name, id), data)).pipe(map(() => item));
  }

  private remove(name: string, id: string): Observable<any> {
    return from(deleteDoc(this.ref(name, id)));
  }

  // ── Candidates ───────────────────────────────────────────────

  /** LIVE — subscribe once, keep alive, unsubscribe onDestroy */
  getCandidates(): Observable<Candidate[]> {
    return this.list<Candidate>('candidates');
  }

  /** ONE-TIME — use after mutations or inside forkJoin */
  fetchCandidates(): Observable<Candidate[]> {
    return this.fetch<Candidate>('candidates');
  }

  addCandidate(c: Omit<Candidate, 'id'>): Observable<Candidate> {
    return this.add<Candidate>('candidates', c);
  }

  updateCandidate(c: Candidate): Observable<Candidate> {
    return this.update<Candidate>('candidates', c);
  }

  deleteCandidate(id: string): Observable<any> {
    return this.remove('candidates', id);
  }

  addCandidateFromApplication(app: Application, extra?: Record<string, any>): Observable<any> {
    const resolvedPhoto = (app as any).photoUrl || app.photo || '';
    return from(getDocs(query(this.col('candidates'), where('applicationId', '==', app.id)))).pipe(
      switchMap((snapshot) => {
        if (!snapshot.empty) {
          // Candidate already exists — just update photo if missing
          const existingDoc = snapshot.docs[0];
          const existingData = existingDoc.data() as Candidate;
          if (resolvedPhoto && !existingData.photo) {
            return from(
              updateDoc(this.ref('candidates', existingDoc.id), { photo: resolvedPhoto }),
            ).pipe(map(() => null));
          }
          return of(null);
        }
        return this.add<Candidate>('candidates', {
          name: app.name,
          position: app.position,
          party: app.party || 'Independent',
          photo: resolvedPhoto,
          votes: 0,
          bio: app.bio || '',
          course: app.course,
          year: app.year,
          status: 'approved',
          electionId: app.electionId,
          applicationId: app.id,
          requirements: app.requirements ?? null,
          registeredAt: new Date().toISOString(),
          registeredBy: 'admin-from-application',
          ...(extra ?? {}),
        });
      }),
    );
  }

  getCandidatesByElection(electionId: string): Observable<Candidate[]> {
    return this.findWhere<Candidate>('candidates', 'electionId', electionId);
  }

  // ── Voters ───────────────────────────────────────────────────

  /** LIVE */
  getVoters(): Observable<Voter[]> {
    return this.list<Voter>('voters');
  }

  /** ONE-TIME */
  fetchVoters(): Observable<Voter[]> {
    return this.fetch<Voter>('voters');
  }

  addVoter(v: Omit<Voter, 'id'>): Observable<Voter> {
    return this.add<Voter>('voters', v);
  }

  updateVoter(v: Voter): Observable<Voter> {
    return this.update<Voter>('voters', v);
  }

  deleteVoter(id: string): Observable<any> {
    return this.remove('voters', id);
  }

  getVoterByStudentId(studentId: string): Observable<Voter[]> {
    return this.findWhere<Voter>('voters', 'studentId', studentId);
  }

  // ── Elections ────────────────────────────────────────────────

  /** LIVE — subscribe once onInit, unsubscribe onDestroy */
  getElections(): Observable<Election[]> {
    return this.list<Election>('elections');
  }

  /** ONE-TIME — use after mutations */
  fetchElections(): Observable<Election[]> {
    return this.fetch<Election>('elections');
  }

  addElection(e: Omit<Election, 'id'>): Observable<Election> {
    return this.add<Election>('elections', e);
  }

  updateElection(e: Election): Observable<Election> {
    return this.update<Election>('elections', e);
  }

  deleteElection(id: string): Observable<any> {
    return this.remove('elections', id);
  }

  archiveElection(id: string): Observable<any> {
    return from(updateDoc(this.ref('elections', id), { archived: true }));
  }

  getActiveElection(): Observable<Election[]> {
    return this.findWhere<Election>('elections', 'status', 'active');
  }

  getElectionById(id: string): Observable<Election | null> {
    return from(
      getDoc(this.ref('elections', id)).then((s) =>
        s.exists() ? ({ id: s.id, ...s.data() } as Election) : null,
      ),
    );
  }

  // ── Applications ─────────────────────────────────────────────

  /** LIVE */
  getApplications(): Observable<Application[]> {
    return this.list<Application>('applications');
  }

  /** ONE-TIME */
  fetchApplications(): Observable<Application[]> {
    return this.fetch<Application>('applications');
  }

  submitApplication(a: Omit<Application, 'id'>): Observable<Application> {
    return this.add<Application>('applications', a);
  }

  updateApplication(a: Application): Observable<Application> {
    return this.update<Application>('applications', a);
  }

  getApplicationByStudentId(id: string): Observable<Application[]> {
    return this.findWhere<Application>('applications', 'studentId', id);
  }

  /** LIVE stream by studentId — used by student-apply for real-time status */
  getApplicationByStudentIdLive(studentId: string): Observable<Application[]> {
    return this.listWhere<Application>('applications', 'studentId', studentId);
  }

  // ── Vote Records ─────────────────────────────────────────────

  /** LIVE */
  getVoteRecords(): Observable<VoteRecord[]> {
    return this.list<VoteRecord>('voteRecords');
  }

  /** ONE-TIME — use inside forkJoin (audit) */
  fetchVoteRecords(): Observable<VoteRecord[]> {
    return this.fetch<VoteRecord>('voteRecords');
  }

  getVoteRecordByStudentId(id: string): Observable<VoteRecord[]> {
    return this.findWhere<VoteRecord>('voteRecords', 'studentId', id);
  }

  // ── Notifications ────────────────────────────────────────────

  addNotification(n: any): Observable<any> {
    return this.add('notifications', n);
  }

  getNotifications(role: string): Observable<any[]> {
    return this.findWhere<any>('notifications', 'role', role);
  }

  getNotificationsByStudentId(studentId: string): Observable<any[]> {
    return this.listWhere<any>('notifications', 'studentId', studentId);
  }

  markNotificationSeen(notificationId: string): Observable<any> {
    return from(updateDoc(this.ref('notifications', notificationId), { seen: true }));
  }

  // ── Audit Logs ───────────────────────────────────────────────

  addAuditLog(log: Omit<AuditLog, 'id'>): Observable<AuditLog> {
    return this.add<AuditLog>('auditLogs', log);
  }

  getAuditLogs(): Observable<AuditLog[]> {
    return this.list<AuditLog>('auditLogs');
  }

  // ── Cast Vote ────────────────────────────────────────────────
  //
  // DEDUPLICATION GUARD:
  //   Before writing anything, check if this student already has a
  //   voteRecord for this election. If yes → throw so the component
  //   shows "already voted" instead of writing a duplicate.
  //   This is the Firestore-level safety net on top of the UI guard.
  //
  castVote(
    voter: Voter,
    election: Election,
    votes: { [position: string]: string },
    candidates: Candidate[],
    allVotes?: { [position: string]: string },
  ): Observable<any> {
    const ABSTAIN = '__ABSTAIN__';

    // Step 0 — Firestore-level duplicate check
    return from(
      getDocs(
        query(
          this.col('voteRecords'),
          where('studentId', '==', voter.studentId),
          where('electionId', '==', election.id),
        ),
      ),
    ).pipe(
      switchMap((existing) => {
        // If a record already exists this student already voted — abort
        if (!existing.empty) {
          throw new Error('You have already submitted your ballot for this election.');
        }

        const record = {
          studentId: voter.studentId,
          electionId: election.id,
          votes: allVotes ?? votes,
          submittedAt: new Date().toISOString(),
        };

        const candidateUpdates = Object.values(votes)
          .filter((cId) => cId && cId !== ABSTAIN)
          .map((cId) => {
            const c = candidates.find((x) => x.id === cId);
            if (!c) throw new Error(`Candidate ${cId} not found`);
            return this.updateCandidate({ ...c, votes: c.votes + 1 });
          });

        // Step 1 — write vote record
        return this.add('voteRecords', record).pipe(
          switchMap(() => {
            const updates: Observable<any>[] = [
              ...candidateUpdates,
              this.updateElection({ ...election, voted: election.voted + 1 }),
            ];

            // Step 2 — mark voter as hasVoted (only when ID is valid)
            if (voter.id && voter.id.trim() !== '') {
              updates.push(
                this.updateVoter({
                  ...voter,
                  hasVoted: true,
                  verifiedAt: new Date().toISOString(),
                }),
              );
            }

            return forkJoin(updates.length > 0 ? updates : [from(Promise.resolve())]);
          }),
        );
      }),
    );
  }
}
