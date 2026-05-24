import { Component, OnInit, OnDestroy, inject, AfterViewInit, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ElectionService, Candidate } from '../../../services/election';
import { AuthService } from '../../../services/auth';
import { Auth, createUserWithEmailAndPassword } from '@angular/fire/auth';
import { Firestore, doc, setDoc } from '@angular/fire/firestore';
import { Subscription } from 'rxjs';
import { take } from 'rxjs/operators';
import { Chart, ArcElement, DoughnutController, Tooltip, Legend } from 'chart.js';
import Swal from 'sweetalert2';

Chart.register(ArcElement, DoughnutController, Tooltip, Legend);

// ── Canonical position order (matches ballot + admin-candidates) ──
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
  '4th Year Rep',
  'Sergeant-at-Arms',
  'Senator',
];

function positionIndex(name: string): number {
  const i = POSITION_ORDER.indexOf(name);
  return i === -1 ? POSITION_ORDER.length : i; // unknowns go to the end
}

export interface Activity {
  type: 'user' | 'vote' | 'warning';
  title: string;
  subtitle: string;
  time: string;
}

interface PositionGroup {
  position: string;
  candidates: Candidate[];
  total: number;
}

@Component({
  selector: 'app-elecom-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './elecom-dashboard.html',
  styleUrl: './elecom-dashboard.scss',
})
export class ElecomDashboard implements OnInit, OnDestroy, AfterViewInit {
  private firebaseAuth = inject(Auth);
  private firestore = inject(Firestore);
  private authSvc = inject(AuthService);

  stats = { totalVoters: 0, voted: 0, notVoted: 0 };

  showAccountModal = false;
  accountForm = { name: '', email: '', password: '', course: '', year: '' };
  creatingAccount = false;

  recentActivities: Activity[] = [];

  livePositionGroups: PositionGroup[] = [];
  activeElectionId: string | null = null;
  activeElectionName: string = '';
  liveLoading = true;
  lastUpdated = '';

  private charts: Map<string, Chart> = new Map();
  private subs: Subscription[] = [];
  private chartsReady = false;

  readonly COLORS = [
    '#6366f1',
    '#22c55e',
    '#f59e0b',
    '#ef4444',
    '#3b82f6',
    '#ec4899',
    '#14b8a6',
    '#f97316',
    '#a855f7',
    '#84cc16',
  ];

  constructor(
    private svc: ElectionService,
    private router: Router,
    private zone: NgZone,
  ) {}

  // ── Lifecycle ─────────────────────────────────────────────────

  ngOnInit(): void {
    this.authSvc.authReady$.pipe(take(1)).subscribe(() => {
      this.loadStats();
      this.loadLiveElection();
    });
  }

  ngAfterViewInit(): void {
    this.chartsReady = true;
  }

  ngOnDestroy(): void {
    this.subs.forEach((s) => s.unsubscribe());
    this.destroyCharts();
  }

  // ── Data loading ──────────────────────────────────────────────

  loadStats(): void {
    const s = this.svc.getVoters().subscribe((voters) => {
      this.stats.totalVoters = voters.length;
      this.stats.voted = voters.filter((v) => v.hasVoted).length;
      this.stats.notVoted = this.stats.totalVoters - this.stats.voted;
    });
    this.subs.push(s);
  }

  loadLiveElection(): void {
    const s = this.svc.getActiveElection().subscribe((elections) => {
      if (elections.length === 0) {
        this.liveLoading = false;
        this.livePositionGroups = [];
        return;
      }
      const election = elections[0];
      this.activeElectionId = election.id;
      this.activeElectionName = election.name;
      this.loadLiveCandidates(election.id);
    });
    this.subs.push(s);
  }

  loadLiveCandidates(electionId: string): void {
    const s = this.svc.getCandidatesByElection(electionId).subscribe((candidates) => {
      this.zone.run(() => {
        // Build position map
        const map = new Map<string, Candidate[]>();
        for (const c of candidates) {
          if (!map.has(c.position)) map.set(c.position, []);
          map.get(c.position)!.push(c);
        }

        // Build groups
        const groups: PositionGroup[] = Array.from(map.entries()).map(([position, cands]) => {
          const sorted = [...cands].sort((a, b) => b.votes - a.votes);
          return {
            position,
            candidates: sorted,
            total: sorted.reduce((sum, c) => sum + (c.votes || 0), 0),
          };
        });

        // ── FIX: sort groups by canonical POSITION_ORDER ──────
        this.livePositionGroups = groups.sort(
          (a, b) => positionIndex(a.position) - positionIndex(b.position),
        );

        this.liveLoading = false;
        this.lastUpdated = new Date().toLocaleTimeString('en-PH', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setTimeout(() => this.renderLiveCharts(), 80);
      });
    });
    this.subs.push(s);
  }

  // ── Charts ────────────────────────────────────────────────────

  renderLiveCharts(): void {
    this.livePositionGroups.forEach((group, i) => {
      const canvasId = `live-pie-${i}`;
      const canvas = document.getElementById(canvasId) as HTMLCanvasElement;
      if (!canvas) return;

      const existing = this.charts.get(canvasId);
      const labels = group.candidates.map((c) => c.name);
      const data = group.candidates.map((c) => c.votes || 0);
      const colors = group.candidates.map((_, j) => this.COLORS[j % this.COLORS.length]);
      const hasVotes = data.some((v) => v > 0);

      if (existing) {
        existing.data.labels = labels;
        existing.data.datasets[0].data = hasVotes ? data : group.candidates.map(() => 1);
        existing.data.datasets[0].backgroundColor = hasVotes ? colors : colors.map((c) => c + '55');
        existing.update('active');
        return;
      }

      const chart = new Chart(canvas, {
        type: 'doughnut',
        data: {
          labels,
          datasets: [
            {
              data: hasVotes ? data : group.candidates.map(() => 1),
              backgroundColor: hasVotes ? colors : colors.map((c) => c + '55'),
              borderColor: '#ffffff',
              borderWidth: 3,
              hoverOffset: 8,
            },
          ],
        },
        options: {
          responsive: false,
          cutout: '62%',
          animation: { animateRotate: true, duration: 600 },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  if (!hasVotes) return ' No votes yet';
                  const val = ctx.parsed as number;
                  const pct = group.total > 0 ? Math.round((val / group.total) * 100) : 0;
                  return ` ${val} votes (${pct}%)`;
                },
              },
            },
          },
        },
      });
      this.charts.set(canvasId, chart);
    });
  }

  destroyCharts(): void {
    this.charts.forEach((c) => c.destroy());
    this.charts.clear();
  }

  // ── Helpers ───────────────────────────────────────────────────

  getPercent(votes: number, total: number): number {
    return total > 0 ? Math.round((votes / total) * 100) : 0;
  }
  getColor(index: number): string {
    return this.COLORS[index % this.COLORS.length];
  }
  get participationRate(): number {
    return this.stats.totalVoters > 0
      ? Math.round((this.stats.voted / this.stats.totalVoters) * 100)
      : 0;
  }

  // ── Account modal ─────────────────────────────────────────────

  openAccountModal() {
    this.showAccountModal = true;
    this.accountForm = { name: '', email: '', password: '', course: '', year: '' };
  }
  closeAccountModal() {
    this.showAccountModal = false;
  }

  async createStudentAccount() {
    if (this.creatingAccount) return; // GUARD: prevent double-submit
    const { name, email, password, course, year } = this.accountForm;
    if (!name || !email || !password) {
      Swal.fire({ icon: 'warning', title: 'Please fill in all required fields.' });
      return;
    }
    this.creatingAccount = true;
    try {
      const credential = await createUserWithEmailAndPassword(this.firebaseAuth, email, password);
      await setDoc(doc(this.firestore, 'users', credential.user.uid), {
        name,
        email,
        role: 'student',
        course,
        year,
        createdAt: new Date().toISOString(),
      });
      this.creatingAccount = false;
      this.closeAccountModal();
      this.addActivity('user', 'Student account created', name, this.nowStr());
      Swal.fire({
        icon: 'success',
        title: 'Student Account Created!',
        text: `${name} can now log in.`,
        timer: 2000,
        showConfirmButton: false,
      });
    } catch (err: any) {
      this.creatingAccount = false;
      if (err.code === 'auth/email-already-in-use')
        Swal.fire({ icon: 'error', title: 'Email already in use.' });
      else if (err.code === 'auth/weak-password')
        Swal.fire({ icon: 'error', title: 'Password must be at least 6 characters.' });
      else Swal.fire({ icon: 'error', title: 'Failed to create account. Try again.' });
    }
  }

  addActivity(type: Activity['type'], title: string, subtitle: string, time: string): void {
    this.recentActivities.unshift({ type, title, subtitle, time });
    if (this.recentActivities.length > 10) this.recentActivities.pop();
  }
  nowStr(): string {
    return new Date().toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' });
  }
  goTo(path: string): void {
    this.router.navigate(['/app/' + path.replace('/', '')]);
  }
}
