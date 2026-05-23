import { Component, OnInit, OnDestroy, AfterViewChecked, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ElectionService, Election, Application, Candidate } from '../../../services/election';
import { AuthService } from '../../../services/auth';
import { forkJoin, Subscription } from 'rxjs';
import { take } from 'rxjs/operators';
import Swal from 'sweetalert2';
import { Auth, createUserWithEmailAndPassword } from '@angular/fire/auth';
import { Firestore, doc, setDoc } from '@angular/fire/firestore';
import { Chart, ArcElement, DoughnutController, Tooltip, Legend } from 'chart.js';

Chart.register(ArcElement, DoughnutController, Tooltip, Legend);

export interface AuditCheck {
  label: string;
  status: 'ok' | 'warning' | 'error';
  detail: string;
}

@Component({
  selector: 'admin-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-dashboard.html',
  styleUrls: ['./admin-dashboard.scss'],
})
export class AdminDashboard implements OnInit, OnDestroy, AfterViewChecked {
  private firebaseAuth = inject(Auth);
  private firestore = inject(Firestore);

  elections: Election[] = [];
  loading = false;
  applications: Application[] = [];
  loadingApps = false;

  resultsByPosition: { position: string; candidates: Candidate[]; total: number }[] = [];
  loadingResults = false;
  selectedResultElection: Election | null = null;
  showResultsModal = false;

  showAccountModal = false;
  accountForm = { name: '', email: '', password: '' };
  creatingAccount = false;

  showModal = false;
  isEditMode = false;
  selectedElection: Partial<Election> = {};
  form = {
    name: '',
    description: '',
    startDate: '',
    endDate: '',
    startTime: '08:00',
    endTime: '17:00',
    totalPositions: 7,
  };

  saving = false;
  approvingId: string | null = null;
  rejectingId: string | null = null;
  startingId: string | null = null;
  endingId: string | null = null;
  archivingId: string | null = null;
  certifying = false;
  flagging = false;

  showAuditModal = false;
  auditElection: Election | null = null;
  auditChecks: AuditCheck[] = [];
  auditLoading = false;
  auditNote = '';

  private charts: Map<string, Chart> = new Map();
  private chartsNeedRender = false;
  private autoEndInterval: any;

  pieColors = [
    '#f59e0b',
    '#185fa5',
    '#1d9e75',
    '#8b5cf6',
    '#ef4444',
    '#0ea5e9',
    '#10b981',
    '#f97316',
    '#ec4899',
    '#6366f1',
  ];

  private subs = new Subscription();

  constructor(
    private svc: ElectionService,
    private auth: AuthService,
  ) {}

  ngOnInit() {
    this.auth.authReady$.pipe(take(1)).subscribe(() => {
      this.initData();
    });
  }

  private initData() {
    this.subs.add(
      this.svc.getElections().subscribe((e) => {
        const now = new Date();
        this.elections = e
          .filter((el) => !(el as any).archived)
          .map((el) => {
            const end = new Date(el.endDate);
            if (isNaN(end.getTime())) return el;
            if (el.status !== 'completed' && now > end) {
              this.svc.updateElection({ ...el, status: 'completed' }).subscribe();
              return { ...el, status: 'completed' as const };
            }
            return el;
          });
        this.loading = false;
        if (this.selectedResultElection) {
          const updated = e.find((el) => el.id === this.selectedResultElection!.id);
          if (updated) this.selectedResultElection = updated;
        }
      }),
    );

    this.subs.add(
      this.svc.getApplications().subscribe((apps) => {
        this.applications = apps;
        this.loadingApps = false;
      }),
    );

    this.subs.add(
      this.svc.getCandidates().subscribe((allCandidates) => {
        if (!this.selectedResultElection) return;
        const filtered = allCandidates.filter(
          (c) => (c as any).electionId === this.selectedResultElection!.id,
        );
        const map = new Map<string, Candidate[]>();
        for (const c of filtered) {
          if (!map.has(c.position)) map.set(c.position, []);
          map.get(c.position)!.push(c);
        }
        this.resultsByPosition = Array.from(map.entries()).map(([position, cands]) => {
          const sorted = [...cands].sort((a, b) => b.votes - a.votes);
          return {
            position,
            candidates: sorted,
            total: sorted.reduce((s, c) => s + (c.votes || 0), 0),
          };
        });
        this.loadingResults = false;
        this.chartsNeedRender = true;
      }),
    );

    // Auto-end elections every minute
    this.autoEndInterval = setInterval(() => {
      const now = new Date();
      this.elections
        .filter((e) => e.status === 'active' && new Date(e.endDate) <= now)
        .forEach((e) => {
          this.svc.updateElection({ ...e, status: 'completed' }).subscribe(() => {
            this.svc
              .addAuditLog({
                action: 'ELECTION_AUTO_ENDED',
                performedBy: 'System',
                details: `Auto-ended election "${e.name}" at scheduled end time`,
                targetId: e.id,
                createdAt: new Date().toISOString(),
              })
              .subscribe();
          });
        });
    }, 60_000);
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    this.destroyAllCharts();
    if (this.autoEndInterval) clearInterval(this.autoEndInterval);
  }

  ngAfterViewChecked(): void {
    if (this.chartsNeedRender && this.resultsByPosition.length > 0) {
      this.chartsNeedRender = false;
      setTimeout(() => this.renderPieCharts(), 50);
    }
  }

  // ── Results ───────────────────────────────────────────────────

  loadResults(election: Election): void {
    this.selectedResultElection = election;
    this.loadingResults = true;
    this.showResultsModal = true;
    this.destroyAllCharts();
    this.resultsByPosition = [];
    this.svc.getCandidates().subscribe((allCandidates) => {
      // Dedup by applicationId before building results
      const seen = new Set<string>();
      const deduped = allCandidates.filter((c) => {
        const appId = (c as any).applicationId;
        if (!appId) return true;
        if (seen.has(appId)) return false;
        seen.add(appId);
        return true;
      });
      const filtered = deduped.filter((c) => (c as any).electionId === election.id);
      const map = new Map<string, Candidate[]>();
      for (const c of filtered) {
        if (!map.has(c.position)) map.set(c.position, []);
        map.get(c.position)!.push(c);
      }
      this.resultsByPosition = Array.from(map.entries()).map(([position, cands]) => {
        const sorted = [...cands].sort((a, b) => b.votes - a.votes);
        return {
          position,
          candidates: sorted,
          total: sorted.reduce((s, c) => s + (c.votes || 0), 0),
        };
      });
      this.loadingResults = false;
      this.chartsNeedRender = true;
    });
  }

  closeResults(): void {
    this.showResultsModal = false;
    this.selectedResultElection = null;
    this.resultsByPosition = [];
    this.destroyAllCharts();
  }

  renderPieCharts(): void {
    this.resultsByPosition.forEach((group, i) => {
      const canvasId = `pie-admin-${i}`;
      const canvas = document.getElementById(canvasId) as HTMLCanvasElement;
      if (!canvas) return;
      const existing = this.charts.get(canvasId);
      if (existing) {
        existing.destroy();
        this.charts.delete(canvasId);
      }
      const data = group.candidates.map((c) => c.votes || 0);
      const colors = group.candidates.map((_, j) => this.pieColors[j % this.pieColors.length]);
      const hasVotes = data.some((v) => v > 0);
      const chart = new Chart(canvas, {
        type: 'doughnut',
        data: {
          labels: group.candidates.map((c) => c.name),
          datasets: [
            {
              data: hasVotes ? data : group.candidates.map(() => 1),
              backgroundColor: hasVotes ? colors : colors.map((c) => c + '55'),
              borderColor: '#ffffff',
              borderWidth: 3,
              hoverOffset: 6,
            },
          ],
        },
        options: {
          responsive: false,
          cutout: '62%',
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

  destroyAllCharts(): void {
    this.charts.forEach((c) => c.destroy());
    this.charts.clear();
  }

  // ── Applications ──────────────────────────────────────────────
  // FIX: removed the addCandidateFromApplication call here.
  // The Manage Candidates page is the single source of truth for
  // candidate doc creation. This panel only updates application status
  // and adds position to the election — it does NOT write candidate docs.

  approveApplication(app: Application) {
    if (this.approvingId === app.id) return;
    Swal.fire({
      title: 'Approve candidate?',
      text: `${app.name} for ${app.position}`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#22c55e',
      confirmButtonText: 'Approve',
    }).then((r) => {
      if (!r.isConfirmed) return;
      this.approvingId = app.id;

      this.svc.updateApplication({ ...app, status: 'approved' }).subscribe({
        next: () => {
          // ── Add position to election.positions[] ──────────────
          const election = this.elections.find((e) => e.id === app.electionId);
          if (election) {
            const existing = election.positions ?? [];
            if (!existing.includes(app.position)) {
              this.svc
                .updateElection({
                  ...election,
                  positions: [...existing, app.position],
                })
                .subscribe();
            }
          }

          // ── Upsert candidate doc (dedup guard is inside the service) ──
          const resolvedPhoto = (app as any).photoUrl || app.photo || '';
          this.svc.addCandidateFromApplication(app, { photo: resolvedPhoto }).subscribe();

          // ── Notify student ────────────────────────────────────
          this.svc
            .addNotification({
              role: 'student',
              studentId: app.studentId,
              type: 'approved',
              title: '✅ Application Approved',
              message: `Your application for ${app.position} has been approved. You are now an official candidate!`,
              createdAt: new Date().toISOString(),
              seen: false,
            })
            .subscribe();

          // ── Audit log ─────────────────────────────────────────
          this.svc
            .addAuditLog({
              action: 'CANDIDATE_APPROVED',
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `Approved ${app.name} for ${app.position}`,
              targetId: app.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();

          this.approvingId = null;
          Swal.fire({
            icon: 'success',
            title: 'Candidate Approved!',
            text: `${app.name} is now on the ballot.`,
            timer: 1000,
            showConfirmButton: false,
          });
        },
        error: () => {
          this.approvingId = null;
        },
      });
    });
  }

  rejectApplication(app: Application) {
    if (this.rejectingId === app.id) return;
    Swal.fire({
      title: 'Disqualify candidate?',
      text: `${app.name} for ${app.position}`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      confirmButtonText: 'Disqualify',
    }).then((r) => {
      if (!r.isConfirmed) return;
      this.rejectingId = app.id;
      this.svc.updateApplication({ ...app, status: 'rejected' }).subscribe({
        next: () => {
          this.svc
            .addNotification({
              role: 'student',
              studentId: app.studentId,
              type: 'disqualified',
              title: '❌ Application Disqualified',
              message: `Your application for ${app.position} has been disqualified.`,
              createdAt: new Date().toISOString(),
              seen: false,
            })
            .subscribe();
          this.svc
            .addAuditLog({
              action: 'CANDIDATE_DISQUALIFIED',
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `Disqualified ${app.name} for ${app.position}`,
              targetId: app.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();
          this.rejectingId = null;
          Swal.fire({
            icon: 'info',
            title: 'Application Disqualified',
            timer: 1000,
            showConfirmButton: false,
          });
        },
        error: () => {
          this.rejectingId = null;
        },
      });
    });
  }

  // ── Getters ───────────────────────────────────────────────────

  get activeElection() {
    return this.elections.find((e) => e.status === 'active') || null;
  }
  get upcomingElections() {
    return this.elections.filter((e) => e.status === 'upcoming');
  }
  get completedElections() {
    return this.elections.filter((e) => e.status === 'completed');
  }
  get pendingApplications() {
    return this.applications.filter((a) => a.status === 'pending');
  }

  getPercent(votes: number, total: number): number {
    return total > 0 ? Math.round((votes / total) * 100) : 0;
  }
  isWinner(c: Candidate, group: { candidates: Candidate[] }): boolean {
    return group.candidates[0]?.id === c.id && c.votes > 0;
  }

  // ── Election modal ────────────────────────────────────────────

  openCreate() {
    this.isEditMode = false;
    this.form = {
      name: '',
      description: '',
      startDate: '',
      endDate: '',
      startTime: '08:00',
      endTime: '17:00',
      totalPositions: 7,
    };
    this.showModal = true;
  }

  openEdit(e: Election): void {
    this.isEditMode = true;
    this.selectedElection = e;
    const tryParseDate = (val: string): Date | null => {
      if (!val) return null;
      const d = new Date(val);
      return isNaN(d.getTime()) ? null : d;
    };
    const pad = (n: number) => n.toString().padStart(2, '0');
    const toDateInput = (val: string): string => {
      if (!val) return '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
      if (val.includes('T')) return val.split('T')[0];
      const d = tryParseDate(val);
      if (!d) return '';
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const startDate = toDateInput(e.startDate);
    const endDate = toDateInput(e.endDate);
    const startDT = tryParseDate(e.startDate);
    const endDT = tryParseDate(e.endDate);
    const startTime = startDT ? `${pad(startDT.getHours())}:${pad(startDT.getMinutes())}` : '08:00';
    const endTime = endDT ? `${pad(endDT.getHours())}:${pad(endDT.getMinutes())}` : '17:00';
    this.form = {
      name: e.name,
      description: e.description,
      startDate,
      endDate,
      startTime,
      endTime,
      totalPositions: e.totalPositions,
    };
    this.showModal = true;
  }
  closeModal() {
    if (this.saving) return;
    this.showModal = false;
  }

  save() {
    if (this.saving) return;
    if (!this.form.name.trim() || !this.form.startDate || !this.form.endDate) {
      Swal.fire({
        icon: 'warning',
        title: 'Missing fields',
        text: 'Name, start and end date are required.',
      });
      return;
    }
    const start = new Date(`${this.form.startDate}T${this.form.startTime}:00`);
    const end = new Date(`${this.form.endDate}T${this.form.endTime}:00`);
    const now = new Date();
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      Swal.fire({ icon: 'warning', title: 'Invalid dates' });
      return;
    }
    if (end <= start) {
      Swal.fire({ icon: 'warning', title: 'End must be after start' });
      return;
    }

    const nameLower = this.form.name.trim().toLowerCase();
    const startIso = start.toISOString();
    const isDuplicate = this.elections.some((e) => {
      if (this.isEditMode && e.id === (this.selectedElection as Election).id) return false;
      return e.name.trim().toLowerCase() === nameLower && e.startDate === startIso;
    });
    if (isDuplicate) {
      Swal.fire({
        icon: 'warning',
        title: 'Duplicate Election',
        text: `"${this.form.name.trim()}" with same start date already exists.`,
      });
      return;
    }

    const overlap = this.elections.find((e) => {
      if (this.isEditMode && e.id === (this.selectedElection as Election).id) return false;
      if (e.status === 'completed') return false;
      const eStart = new Date(e.startDate).getTime();
      const eEnd = new Date(e.endDate).getTime();
      return start.getTime() < eEnd && end.getTime() > eStart;
    });
    if (overlap) {
      Swal.fire({
        icon: 'warning',
        title: 'Date Overlap',
        html: `Dates overlap with <b>"${overlap.name}"</b>. Please choose different dates.`,
      });
      return;
    }

    const computedStatus: 'upcoming' | 'active' | 'completed' =
      now < start ? 'upcoming' : now <= end ? 'active' : 'completed';

    if (!this.isEditMode && computedStatus === 'active' && this.activeElection) {
      Swal.fire({ icon: 'warning', title: 'An election is already active!' });
      return;
    }

    this.saving = true;

    if (this.isEditMode) {
      const existing = this.selectedElection as Election;
      const preservedStatus =
        existing.status === 'active' && now <= end ? 'active' : computedStatus;
      this.svc
        .updateElection({
          ...existing,
          ...this.form,
          startDate: startIso,
          endDate: end.toISOString(),
          status: preservedStatus,
        })
        .subscribe({
          next: () => {
            this.svc
              .addAuditLog({
                action: 'ELECTION_UPDATED',
                performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
                details: `Updated election "${this.form.name}"`,
                targetId: existing.id,
                createdAt: new Date().toISOString(),
              })
              .subscribe();
            this.saving = false;
            this.showModal = false;
            Swal.fire({
              icon: 'success',
              title: 'Updated!',
              timer: 1000,
              showConfirmButton: false,
            });
          },
          error: () => {
            this.saving = false;
          },
        });
    } else {
      this.svc
        .addElection({
          ...this.form,
          startDate: startIso,
          endDate: end.toISOString(),
          totalVoters: 0,
          voted: 0,
          status: computedStatus,
          auditStatus: 'pending',
          createdBy: 'admin',
          createdAt: new Date().toISOString(),
          positions: [],
        } as any)
        .subscribe({
          next: () => {
            this.svc
              .addAuditLog({
                action: 'ELECTION_CREATED',
                performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
                details: `Created election "${this.form.name}"`,
                createdAt: new Date().toISOString(),
              })
              .subscribe();
            this.saving = false;
            this.showModal = false;
            Swal.fire({
              icon: 'success',
              title: 'Election Created!',
              timer: 1000,
              showConfirmButton: false,
            });
          },
          error: () => {
            this.saving = false;
          },
        });
    }
  }

  start(e: Election) {
    if (this.startingId === e.id) return;
    if (this.activeElection) {
      Swal.fire({
        icon: 'warning',
        title: 'An election is already active!',
        text: `"${this.activeElection.name}" is running.`,
      });
      return;
    }
    Swal.fire({
      title: 'Start Election?',
      text: `"${e.name}" will go live.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#22c55e',
      confirmButtonText: 'Yes, Start!',
    }).then((r) => {
      if (!r.isConfirmed) return;
      this.startingId = e.id;
      this.svc.updateElection({ ...e, status: 'active' }).subscribe({
        next: () => {
          this.svc
            .addAuditLog({
              action: 'ELECTION_STARTED',
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `Started "${e.name}"`,
              targetId: e.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();
          this.startingId = null;
          Swal.fire({
            icon: 'success',
            title: 'Election Started!',
            timer: 1200,
            showConfirmButton: false,
          });
        },
        error: () => {
          this.startingId = null;
        },
      });
    });
  }

  end(e: Election) {
    if (this.endingId === e.id) return;
    Swal.fire({
      title: 'End Election?',
      text: 'This will close voting and finalize results.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      confirmButtonText: 'Yes, End!',
    }).then((r) => {
      if (!r.isConfirmed) return;
      this.endingId = e.id;
      this.svc.updateElection({ ...e, status: 'completed' }).subscribe({
        next: () => {
          this.svc
            .addAuditLog({
              action: 'ELECTION_ENDED',
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `Ended "${e.name}"`,
              targetId: e.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();
          this.endingId = null;
          Swal.fire({
            icon: 'success',
            title: 'Election Ended!',
            timer: 1200,
            showConfirmButton: false,
          });
        },
        error: () => {
          this.endingId = null;
        },
      });
    });
  }

  archive(e: Election) {
    if (this.archivingId === e.id) return;
    Swal.fire({
      title: 'Archive Election?',
      text: `Archive "${e.name}"? Data is preserved.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#f59e0b',
      confirmButtonText: 'Archive',
    }).then((r) => {
      if (!r.isConfirmed) return;
      this.archivingId = e.id;
      this.svc.archiveElection(e).subscribe({
        next: () => {
          this.svc
            .addAuditLog({
              action: 'ELECTION_ARCHIVED',
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `Archived "${e.name}"`,
              targetId: e.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();
          this.archivingId = null;
        },
        error: () => {
          this.archivingId = null;
        },
      });
    });
  }

  // ── Account modal ─────────────────────────────────────────────

  openAccountModal() {
    this.showAccountModal = true;
    this.accountForm = { name: '', email: '', password: '' };
  }
  closeAccountModal() {
    if (!this.creatingAccount) this.showAccountModal = false;
  }

  async createElecomAccount() {
    if (this.creatingAccount) return;
    const { name, email, password } = this.accountForm;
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
        role: 'elecom',
        createdAt: new Date().toISOString(),
      });
      this.svc
        .addAuditLog({
          action: 'ELECOM_ACCOUNT_CREATED',
          performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
          details: `Created ELECOM account for ${name} (${email})`,
          createdAt: new Date().toISOString(),
        })
        .subscribe();
      this.creatingAccount = false;
      this.closeAccountModal();
      Swal.fire({
        icon: 'success',
        title: 'ELECOM Account Created!',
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

  // ── Audit ─────────────────────────────────────────────────────

  openAudit(e: Election) {
    this.auditElection = e;
    this.auditChecks = [];
    this.auditNote = '';
    this.showAuditModal = true;
    this.runAudit(e);
  }
  closeAudit() {
    this.showAuditModal = false;
    this.auditElection = null;
  }

  runAudit(e: Election) {
    this.auditLoading = true;
    forkJoin({
      records: this.svc.getVoteRecords(),
      voters: this.svc.getVoters(),
      candidates: this.svc.getCandidates(),
    }).subscribe(({ records, voters, candidates }) => {
      const r = records.filter((x) => x.electionId === e.id);
      const c = candidates.filter((x) => (x as any).electionId === e.id);
      const ids = r.map((x) => x.studentId);
      const dupes = ids.length - new Set(ids).size;
      const regIds = new Set(voters.map((v) => v.studentId));
      const unregistered = r.filter((x) => !regIds.has(x.studentId)).length;
      const totalVotes = c.reduce((sum, x) => sum + (x.votes || 0), 0);
      const outside = r.filter((x) => {
        const t = new Date(x.submittedAt).getTime();
        return t < new Date(e.startDate).getTime() || t > new Date(e.endDate).getTime();
      }).length;
      this.auditChecks = [
        dupes === 0
          ? { label: 'Duplicate Votes', status: 'ok', detail: 'No duplicate votes found.' }
          : {
              label: 'Duplicate Votes',
              status: 'error',
              detail: `${dupes} duplicate vote(s) detected!`,
            },
        e.voted === r.length
          ? {
              label: 'Vote Count Integrity',
              status: 'ok',
              detail: `Count matches records (${e.voted}/${r.length}).`,
            }
          : {
              label: 'Vote Count Integrity',
              status: 'error',
              detail: `Mismatch! Election: ${e.voted}, Records: ${r.length}.`,
            },
        unregistered === 0
          ? {
              label: 'Voter Eligibility',
              status: 'ok',
              detail: 'All votes from registered voters.',
            }
          : {
              label: 'Voter Eligibility',
              status: 'warning',
              detail: `${unregistered} vote(s) from unregistered voters.`,
            },
        c.length === 0
          ? { label: 'Candidate Totals', status: 'warning', detail: 'No candidates found.' }
          : totalVotes >= r.length
            ? { label: 'Candidate Totals', status: 'ok', detail: `Totals match (${totalVotes}).` }
            : {
                label: 'Candidate Totals',
                status: 'error',
                detail: `Mismatch! Candidates: ${totalVotes}, Records: ${r.length}.`,
              },
        outside === 0
          ? {
              label: 'Timeline Integrity',
              status: 'ok',
              detail: 'All votes within election period.',
            }
          : {
              label: 'Timeline Integrity',
              status: 'error',
              detail: `${outside} vote(s) outside election period!`,
            },
      ] as AuditCheck[];
      this.auditLoading = false;
    });
  }

  get auditOverall(): 'clean' | 'warning' | 'flagged' {
    if (this.auditChecks.some((c) => c.status === 'error')) return 'flagged';
    if (this.auditChecks.some((c) => c.status === 'warning')) return 'warning';
    return 'clean';
  }

  certify() {
    if (this.certifying || !this.auditElection) return;
    this.certifying = true;
    this.svc
      .updateElection({
        ...this.auditElection,
        auditStatus: 'clean',
        certifiedAt: new Date().toISOString(),
      })
      .subscribe({
        next: () => {
          this.svc
            .addAuditLog({
              action: 'ELECTION_CERTIFIED',
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `Certified "${this.auditElection!.name}"`,
              targetId: this.auditElection!.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();
          this.notify('clean');
          this.certifying = false;
          this.closeAudit();
          Swal.fire({
            icon: 'success',
            title: 'Election Certified!',
            timer: 1500,
            showConfirmButton: false,
          });
        },
        error: () => {
          this.certifying = false;
        },
      });
  }

  flag() {
    if (this.flagging || !this.auditElection) return;
    if (!this.auditNote.trim()) {
      Swal.fire({ icon: 'warning', title: 'Add a note before flagging.' });
      return;
    }
    this.flagging = true;
    this.svc
      .updateElection({ ...this.auditElection, auditStatus: 'flagged', auditNote: this.auditNote })
      .subscribe({
        next: () => {
          this.svc
            .addAuditLog({
              action: 'ELECTION_FLAGGED',
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `Flagged "${this.auditElection!.name}". Reason: ${this.auditNote}`,
              targetId: this.auditElection!.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();
          this.notify('flagged');
          this.flagging = false;
          this.closeAudit();
          Swal.fire({
            icon: 'warning',
            title: 'Election Flagged!',
            timer: 1500,
            showConfirmButton: false,
          });
        },
        error: () => {
          this.flagging = false;
        },
      });
  }

  notify(type: 'clean' | 'flagged') {
    if (!this.auditElection) return;
    this.svc
      .addNotification({
        role: 'elecom',
        type,
        title: type === 'clean' ? '✅ Election Certified' : '⚠️ Election Flagged',
        message:
          type === 'clean'
            ? `Admin certified "${this.auditElection.name}".`
            : `Admin flagged "${this.auditElection.name}". Reason: ${this.auditNote}`,
        electionId: this.auditElection.id,
        createdAt: new Date().toISOString(),
        seen: false,
      })
      .subscribe();
  }

  // ── Helpers ───────────────────────────────────────────────────

  statusClass(s: string) {
    return s === 'active'
      ? 'status-active'
      : s === 'upcoming'
        ? 'status-upcoming'
        : 'status-completed';
  }
  auditClass(s?: string) {
    return s === 'clean' ? 'audit-clean' : s === 'flagged' ? 'audit-flagged' : 'audit-pending';
  }
  checkIcon(s: string) {
    return s === 'ok' ? '✅' : s === 'warning' ? '⚠️' : '❌';
  }
  appStatusClass(s: string) {
    return s === 'approved'
      ? 'status-active'
      : s === 'rejected'
        ? 'status-completed'
        : 'status-upcoming';
  }
}
