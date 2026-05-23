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
  setDoc,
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
  archived?: boolean;
  archivedAt?: string | null;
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
function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

@Injectable({ providedIn: 'root' })
export class ElectionService {
  private fs = inject(Firestore);

  private col(name: string) {
    return collection(this.fs, name);
  }
  private ref(name: string, id: string) {
    return doc(this.fs, name, id);
  }

  private list<T>(name: string): Observable<T[]> {
    return collectionData(this.col(name), { idField: 'id' }) as Observable<T[]>;
  }

  private listWhere<T>(name: string, field: string, value: string): Observable<T[]> {
    return collectionData(query(this.col(name), where(field, '==', value)), {
      idField: 'id',
    }) as Observable<T[]>;
  }

  private fetch<T>(name: string): Observable<T[]> {
    return from(
      getDocs(this.col(name)).then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }) as T)),
    );
  }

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
  getCandidates(): Observable<Candidate[]> {
    return this.list<Candidate>('candidates');
  }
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

  // ── Check if a candidate with same name+position+electionId already exists ──────
  checkCandidateExists(
    name: string,
    position: string,
    electionId: string,
  ): Observable<Candidate | null> {
    return from(
      getDocs(
        query(
          this.col('candidates'),
          where('electionId', '==', electionId),
          where('position', '==', position),
        ),
      ).then((snap) => {
        const normalized = name.trim().toLowerCase();
        const match = snap.docs.find(
          (d) => (d.data() as any).name?.trim().toLowerCase() === normalized,
        );
        return match ? ({ id: match.id, ...match.data() } as Candidate) : null;
      }),
    );
  }

  // ── Deduplicate by name+position+electionId. If a candidate with the same
  //    name+position already exists in this election, reuse that doc.
  //    This prevents the same real person from appearing twice on the ballot
  //    even if they applied from multiple student accounts.
  addCandidateFromApplication(app: Application, extra?: Record<string, any>): Observable<any> {
    const resolvedPhoto = (app as any).photoUrl || app.photo || extra?.['photo'] || '';

    return this.checkCandidateExists(app.name, app.position, app.electionId).pipe(
      switchMap((existing) => {
        const nameSlug = slugify(app.name);
        const posSlug = slugify(app.position);
        const elecSlug = slugify(app.electionId);
        // Stable doc ID keyed on name+position+election — not studentId.
        const docId = existing?.id ?? `cand_${elecSlug}_${nameSlug}_${posSlug}`;
        const docRef = doc(this.fs, 'candidates', docId);

        const data = {
          name: app.name,
          position: app.position,
          party: app.party || 'Independent',
          photo: resolvedPhoto || existing?.photo || '',
          votes: existing?.votes ?? 0,
          bio: app.bio || '',
          course: app.course,
          year: app.year,
          status: 'approved',
          electionId: app.electionId,
          studentId: app.studentId,
          applicationId: app.id,
          requirements: app.requirements ?? null,
          registeredAt: (existing as any)?.registeredAt ?? new Date().toISOString(),
          registeredBy: 'admin-from-application',
          ...(extra ?? {}),
        };

        return from(setDoc(docRef, data, { merge: true })).pipe(
          map(() => ({ id: docId, ...data })),
        );
      }),
    );
  }

  getCandidatesByElection(electionId: string): Observable<Candidate[]> {
    return this.findWhere<Candidate>('candidates', 'electionId', electionId);
  }

  // ── Voters ───────────────────────────────────────────────────
  getVoters(): Observable<Voter[]> {
    return this.list<Voter>('voters');
  }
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
  getElections(): Observable<Election[]> {
    return this.list<Election>('elections');
  }
  fetchElections(): Observable<Election[]> {
    return this.fetch<Election>('elections');
  }

  addElection(e: Omit<Election, 'id'>): Observable<Election> {
    const docId =
      (e.name as string)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') +
      '-' +
      Date.now();
    const ref = doc(this.fs, 'elections', docId);
    return from(setDoc(ref, e)).pipe(map(() => ({ id: docId, ...e }) as Election));
  }

  updateElection(e: Election): Observable<Election> {
    return this.update<Election>('elections', e);
  }
  deleteElection(id: string): Observable<any> {
    return this.remove('elections', id);
  }

  archiveElection(e: Election): Observable<any> {
    return this.update<Election>('elections', { ...e, archived: true });
  }

  unarchiveElection(e: Election): Observable<Election> {
    return this.update<Election>('elections', {
      ...e,
      archived: false,
      archivedAt: null,
    });
  }

  getActiveElection(): Observable<Election[]> {
    return this.listWhere<Election>('elections', 'status', 'active');
  }

  getElectionById(id: string): Observable<Election | null> {
    return from(
      getDoc(this.ref('elections', id)).then((s) =>
        s.exists() ? ({ id: s.id, ...s.data() } as Election) : null,
      ),
    );
  }

  // ── Applications ─────────────────────────────────────────────
  getApplications(): Observable<Application[]> {
    return this.list<Application>('applications');
  }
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

  getApplicationByStudentIdLive(studentId: string): Observable<Application[]> {
    return this.listWhere<Application>('applications', 'studentId', studentId);
  }

  // ── Vote Records ─────────────────────────────────────────────
  getVoteRecords(): Observable<VoteRecord[]> {
    return this.list<VoteRecord>('voteRecords');
  }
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
  castVote(
    voter: Voter,
    election: Election,
    votes: { [position: string]: string },
    candidates: Candidate[],
    allVotes?: { [position: string]: string },
  ): Observable<any> {
    const ABSTAIN = '__ABSTAIN__';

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

        return this.add('voteRecords', record).pipe(
          switchMap(() => {
            const updates: Observable<any>[] = [
              ...candidateUpdates,
              this.updateElection({ ...election, voted: election.voted + 1 }),
            ];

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
