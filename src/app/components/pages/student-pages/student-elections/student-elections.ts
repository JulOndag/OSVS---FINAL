import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs/operators';
import { take } from 'rxjs/operators';
import { Subscription } from 'rxjs';
import { ElectionService, Election, Candidate, VoteRecord } from '../../../../services/election';
import { AuthService } from '../../../../services/auth';

interface VoteHistoryItem {
  position: string;
  candidateName: string;
  party: string;
  abstained: boolean;
}

interface ElectionHistory {
  election: Election;
  items: VoteHistoryItem[];
}

@Component({
  selector: 'app-student-elections',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './student-elections.html',
  styleUrl: './student-elections.scss',
})
export class StudentElections implements OnInit, OnDestroy {
  elections: Election[] = [];
  loading = true;
  votedElectionIds = new Set<string>();
  historyModal: ElectionHistory | null = null;
  historyLoading = false;

  private subs = new Subscription();

  constructor(
    private svc: ElectionService,
    private router: Router,
    public auth: AuthService,
  ) {}

  ngOnInit(): void {
    this.auth.authReady$.pipe(take(1)).subscribe(() => {
      this.subs.add(
        this.svc.getElections().subscribe((elections) => {
          // ── FIX: hide archived elections from students ──
          this.elections = elections.filter((e) => !e.archived);
          this.loading = false;
        }),
      );
      this.loadVotedIds();
    });

    this.subs.add(
      this.router.events
        .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
        .subscribe((e) => {
          if (e.urlAfterRedirects.includes('student-elections')) {
            this.loadVotedIds();
          }
        }),
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  private loadVotedIds(): void {
    const user = this.auth.getCurrentUser();
    if (!user) return;
    const studentId = user.studentId ?? user.id;
    this.svc.getVoteRecordByStudentId(studentId).subscribe((records: VoteRecord[]) => {
      this.votedElectionIds = new Set(records.map((r) => r.electionId));
    });
  }

  goToBallot(election: Election): void {
    this.router.navigate(['/app/student-ballot', election.id]);
  }
  goToDetails(election: Election): void {
    this.router.navigate(['/app/student-details', election.id]);
  }

  getStatusLabel(status: string): string {
    const map: Record<string, string> = {
      active: 'Active',
      upcoming: 'Upcoming',
      completed: 'Completed',
    };
    return map[status] ?? status;
  }

  canVote(election: Election): boolean {
    return election.status === 'active' && !this.votedElectionIds.has(election.id);
  }
  hasVotedIn(election: Election): boolean {
    return election.status === 'active' && this.votedElectionIds.has(election.id);
  }
  isCertified(election: Election): boolean {
    return election.auditStatus === 'clean';
  }

  openHistory(election: Election): void {
    this.historyLoading = true;
    this.historyModal = { election, items: [] };
    const user = this.auth.getCurrentUser();
    if (!user) {
      this.historyLoading = false;
      return;
    }
    const studentId = user.studentId ?? user.id;
    let record: VoteRecord | null = null;
    let candidates: Candidate[] = [];
    let done = 0;
    const tryBuild = () => {
      done++;
      if (done < 2) return;
      if (!record) {
        this.historyModal = {
          election,
          items: [
            { position: 'No vote record found', candidateName: '', party: '', abstained: false },
          ],
        };
        this.historyLoading = false;
        return;
      }
      const items: VoteHistoryItem[] = Object.entries(record.votes).map(([pos, cId]) => {
        if (!cId) return { position: pos, candidateName: 'Abstained', party: '', abstained: true };
        const cand = candidates.find((c) => c.id === cId);
        return {
          position: pos,
          candidateName: cand?.name ?? 'Unknown Candidate',
          party: cand?.party ?? '',
          abstained: false,
        };
      });
      this.historyModal = { election, items };
      this.historyLoading = false;
    };
    this.svc.getVoteRecordByStudentId(studentId).subscribe((records) => {
      record = records.find((r) => r.electionId === election.id) ?? null;
      tryBuild();
    });
    this.svc.getCandidatesByElection(election.id).subscribe((cands) => {
      candidates = cands;
      tryBuild();
    });
  }

  closeHistory(): void {
    this.historyModal = null;
  }
}
