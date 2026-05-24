import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../../services/auth';
import {
  ElectionService,
  Election,
  Voter,
  Application,
  Candidate,
} from '../../../services/election';

const POSITION_ORDER = [
  'President',
  'Vice President',
  'Secretary',
  'Treasurer',
  'Auditor',
  'PRO',
  'PRO / PIO',
  'Business Manager',
  '1st Year Rep',
  '2nd Year Rep',
  '3rd Year Rep',
  'Sergeant-at-Arms',
  'Senator',
];

function sortByPositionOrder(a: string, b: string): number {
  const ai = POSITION_ORDER.indexOf(a);
  const bi = POSITION_ORDER.indexOf(b);
  if (ai === -1 && bi === -1) return a.localeCompare(b);
  if (ai === -1) return 1;
  if (bi === -1) return -1;
  return ai - bi;
}

@Component({
  selector: 'app-student-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './student-dashboard.html',
  styleUrl: './student-dashboard.scss',
})
export class StudentDashboard implements OnInit, OnDestroy {
  elections: Election[] = [];
  voter: Voter | null = null;
  application: Application | null = null;
  candidates: Candidate[] = [];
  activeElection: Election | null = null;
  loading = true;

  activeTab: 'overview' | 'candidates' | 'results' = 'overview';
  selectedPosition = 'all';

  private refreshInterval: any;

  constructor(
    public auth: AuthService,
    private svc: ElectionService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    const user = this.auth.getCurrentUser();
    if (!user) {
      this.loading = false;
      return;
    }

    this.svc.getElections().subscribe((elections) => {
      this.elections = elections;
      this.activeElection = elections.find((e) => e.status === 'active') || null;
      this.loadCandidatesForActiveElection();
    });

    const lookupId = (user as any).studentId || user.email || user.id;

    this.svc.getVoterByStudentId(lookupId).subscribe((voters: Voter[]) => {
      this.voter = voters[0] || null;
    });

    this.svc.getApplicationByStudentId(lookupId).subscribe((apps: Application[]) => {
      this.application = apps[0] || null;
      this.loading = false;
    });

    this.refreshInterval = setInterval(() => this.refreshResults(), 15000);
  }

  ngOnDestroy(): void {
    if (this.refreshInterval) clearInterval(this.refreshInterval);
  }

  private loadCandidatesForActiveElection(): void {
    this.svc.getCandidates().subscribe((all) => {
      if (this.activeElection) {
        this.candidates = all.filter(
          (c) => c.status === 'approved' && (c as any).electionId === this.activeElection!.id,
        );
      } else {
        this.candidates = [];
      }
    });
  }

  refreshResults(): void {
    this.svc.getElections().subscribe((elections) => {
      this.elections = elections;
      this.activeElection = elections.find((e) => e.status === 'active') || null;
      this.loadCandidatesForActiveElection();
    });
  }

  // ── Getters ───────────────────────────────────────────────────

  get activeElections(): Election[] {
    return this.elections.filter((e) => e.status === 'active');
  }
  get upcomingElections(): Election[] {
    return this.elections.filter((e) => e.status === 'upcoming');
  }
  get isRegistered(): boolean {
    return !!this.voter;
  }
  get hasVoted(): boolean {
    return this.voter?.hasVoted ?? false;
  }
  get totalVotes(): number {
    return this.candidates.reduce((s, c) => s + (c.votes || 0), 0);
  }
  get turnoutPercent(): number {
    if (!this.activeElection || !this.activeElection.totalVoters) return 0;
    return Math.round((this.activeElection.voted / this.activeElection.totalVoters) * 100);
  }

  // ── Candidates tab ────────────────────────────────────────────

  /** Positions sorted by POSITION_ORDER for the filter dropdown */
  get allPositions(): string[] {
    const positions = [...new Set(this.candidates.map((c) => c.position))];
    return positions.sort(sortByPositionOrder);
  }

  get filteredCandidates(): Candidate[] {
    if (this.selectedPosition === 'all') return this.candidates;
    return this.candidates.filter((c) => c.position === this.selectedPosition);
  }

  // ── Results tab ───────────────────────────────────────────────

  /** Positions grouped and sorted by POSITION_ORDER */
  get resultsByPosition(): { position: string; candidates: Candidate[]; totalVotes: number }[] {
    const map = new Map<string, Candidate[]>();
    for (const c of this.candidates) {
      if (!map.has(c.position)) map.set(c.position, []);
      map.get(c.position)!.push(c);
    }

    return Array.from(map.entries())
      .sort(([a], [b]) => sortByPositionOrder(a, b))
      .map(([position, cands]) => {
        const sorted = [...cands].sort((a, b) => b.votes - a.votes);
        return {
          position,
          candidates: sorted,
          totalVotes: sorted.reduce((s, c) => s + (c.votes || 0), 0),
        };
      });
  }

  getPercentage(votes: number, total: number): number {
    return total > 0 ? Math.round((votes / total) * 100) : 0;
  }

  isWinner(c: Candidate, group: { candidates: Candidate[] }): boolean {
    return group.candidates[0]?.id === c.id && c.votes > 0;
  }

  getInitial(name: string): string {
    return name?.charAt(0)?.toUpperCase() || '?';
  }

  // ── Navigation ────────────────────────────────────────────────

  goToVote(election: Election): void {
    this.router.navigate(['/app/student-ballot', election.id]);
  }
  goToElections(): void {
    this.router.navigate(['/app/student-elections']);
  }
  goToApply(): void {
    this.router.navigate(['/app/student-apply']);
  }
}
