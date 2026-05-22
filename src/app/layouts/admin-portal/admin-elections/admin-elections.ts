import { Component, OnInit, OnDestroy, AfterViewChecked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription, forkJoin } from 'rxjs';
import { ElectionService, Election, Candidate } from '../../../services/election';
import { Chart, ArcElement, DoughnutController, Tooltip, Legend } from 'chart.js';
import Swal from 'sweetalert2';

Chart.register(ArcElement, DoughnutController, Tooltip, Legend);

export interface AuditCheck {
  label: string;
  status: 'ok' | 'warning' | 'error';
  detail: string;
}

@Component({
  selector: 'admin-elections',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-elections.html',
  styleUrls: ['./admin-elections.scss'],
})
export class AdminElections implements OnInit, OnDestroy, AfterViewChecked {
  elections: Election[] = [];
  loading = false;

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

  // ── Submit guards ─────────────────────────────────────────────
  saving = false;
  startingId: string | null = null;
  endingId: string | null = null;
  archivingId: string | null = null;
  certifying = false;
  flagging = false;

  showViewModal = false;
  viewingElection: Election | null = null;

  showResultsModal = false;
  selectedResultElection: Election | null = null;
  resultsByPosition: { position: string; candidates: Candidate[]; total: number }[] = [];
  loadingResults = false;

  private charts: Map<string, Chart> = new Map();
  private chartsNeedRender = false;

  readonly pieColors = [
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

  showAuditModal = false;
  auditElection: Election | null = null;
  auditChecks: AuditCheck[] = [];
  auditLoading = false;
  auditNote = '';

  private electionSub?: Subscription;
  private autoEndInterval: any;

  constructor(private svc: ElectionService) {}

  ngOnInit(): void {
    this.loading = true;
    this.electionSub = this.svc.getElections().subscribe((e) => {
      this.elections = e.filter((el) => !(el as any).archived);
      this.loading = false;
    });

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
                details: `Auto-ended "${e.name}"`,
                targetId: e.id,
                createdAt: new Date().toISOString(),
              })
              .subscribe();
          });
        });
    }, 60_000);
  }

  ngOnDestroy(): void {
    this.electionSub?.unsubscribe();
    this.destroyAllCharts();
    if (this.autoEndInterval) clearInterval(this.autoEndInterval);
  }

  ngAfterViewChecked(): void {
    if (this.chartsNeedRender && this.resultsByPosition.length > 0) {
      this.chartsNeedRender = false;
      setTimeout(() => this.renderPieCharts(), 50);
    }
  }

  get activeElection(): Election | null {
    return this.elections.find((e) => e.status === 'active') || null;
  }
  get turnoutPercent(): number {
    if (!this.activeElection || this.activeElection.totalVoters === 0) return 0;
    return Math.round((this.activeElection.voted / this.activeElection.totalVoters) * 100);
  }
  getTurnout(e: Election): number {
    return e.totalVoters > 0 ? Math.round((e.voted / e.totalVoters) * 100) : 0;
  }
  getStatusLabel(status: string): string {
    return (
      (
        { upcoming: 'Upcoming', active: 'Active', completed: 'Completed' } as Record<string, string>
      )[status] ?? status
    );
  }
  getPercent(votes: number, total: number): number {
    return total > 0 ? Math.round((votes / total) * 100) : 0;
  }
  isWinner(c: Candidate, group: { candidates: Candidate[] }): boolean {
    return group.candidates[0]?.id === c.id && c.votes > 0;
  }

  openCreate(): void {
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

    // ── FIX: safely extract YYYY-MM-DD regardless of format ──
    const toDateInput = (val: string): string => {
      if (!val) return '';
      // Already YYYY-MM-DD
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
      // ISO string — split at T
      if (val.includes('T')) return val.split('T')[0];
      // Fallback — try parsing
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
  closeModal(): void {
    if (this.saving) return; // don't close while saving
    this.showModal = false;
  }

  save(): void {
    if (this.saving) return; // ── GUARD: block double-click
    if (!this.form.name || !this.form.startDate || !this.form.endDate) return;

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

    const status: 'upcoming' | 'active' | 'completed' =
      now < start ? 'upcoming' : now <= end ? 'active' : 'completed';

    this.saving = true;

    if (this.isEditMode) {
      this.svc
        .updateElection({
          ...(this.selectedElection as Election),
          ...this.form,
          startDate: start.toISOString(),
          endDate: end.toISOString(),
          status,
        })
        .subscribe({
          next: () => {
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
          startDate: start.toISOString(),
          endDate: end.toISOString(),
          totalVoters: 0,
          voted: 0,
          status,
          auditStatus: 'pending',
          createdBy: 'admin',
          createdAt: new Date().toISOString(),
        } as any)
        .subscribe({
          next: () => {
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

  viewElection(e: Election): void {
    this.viewingElection = e;
    this.showViewModal = true;
  }
  closeViewModal(): void {
    this.showViewModal = false;
    this.viewingElection = null;
  }

  loadResults(election: Election): void {
    this.selectedResultElection = election;
    this.loadingResults = true;
    this.showResultsModal = true;
    this.destroyAllCharts();
    this.resultsByPosition = [];

    this.svc.fetchCandidates().subscribe((candidates) => {
      const filtered = candidates.filter((c) => (c as any).electionId === election.id);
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
      const canvasId = `pie-elec-${i}`;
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
                  return ` ${val} votes (${group.total > 0 ? Math.round((val / group.total) * 100) : 0}%)`;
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

  start(e: Election): void {
    if (this.startingId === e.id) return; // ── GUARD
    if (this.activeElection) {
      Swal.fire({
        icon: 'warning',
        title: 'An election is already active!',
        text: 'End the current election first.',
      });
      return;
    }
    Swal.fire({
      title: 'Start Election?',
      text: `"${e.name}" will go live immediately.`,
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
              performedBy: 'Admin',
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

  end(e: Election): void {
    if (this.endingId === e.id) return; // ── GUARD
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
              performedBy: 'Admin',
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

  archive(e: Election): void {
    if (this.archivingId === e.id) return; // ── GUARD
    const isActive = e.status === 'active';
    Swal.fire({
      title: isActive ? '⚠️ Archive Active Election?' : 'Archive Election?',
      text: isActive
        ? `"${e.name}" is LIVE. Archiving hides it from all views.`
        : `Archive "${e.name}"? Data is preserved.`,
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
              performedBy: 'Admin',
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

  openAudit(e: Election): void {
    this.auditElection = e;
    this.auditChecks = [];
    this.auditNote = '';
    this.showAuditModal = true;
    this.runAudit(e);
  }
  closeAudit(): void {
    this.showAuditModal = false;
    this.auditElection = null;
  }

  runAudit(e: Election): void {
    this.auditLoading = true;
    forkJoin({
      records: this.svc.fetchVoteRecords(),
      voters: this.svc.fetchVoters(),
      candidates: this.svc.fetchCandidates(),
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
              detail: `Matches (${e.voted}/${r.length}).`,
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
      ];
      this.auditLoading = false;
    });
  }

  get auditOverall(): 'clean' | 'warning' | 'flagged' {
    if (this.auditChecks.some((c) => c.status === 'error')) return 'flagged';
    if (this.auditChecks.some((c) => c.status === 'warning')) return 'warning';
    return 'clean';
  }

  certify(): void {
    if (this.certifying || !this.auditElection) return; // ── GUARD
    this.certifying = true;
    this.svc
      .updateElection({
        ...this.auditElection,
        auditStatus: 'clean',
        certifiedAt: new Date().toISOString(),
      })
      .subscribe({
        next: () => {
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

  flag(): void {
    if (this.flagging || !this.auditElection) return; // ── GUARD
    if (!this.auditNote.trim()) {
      Swal.fire({ icon: 'warning', title: 'Add a note before flagging.' });
      return;
    }
    this.flagging = true;
    this.svc
      .updateElection({ ...this.auditElection, auditStatus: 'flagged', auditNote: this.auditNote })
      .subscribe({
        next: () => {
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

  notify(type: 'clean' | 'flagged'): void {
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

  statusClass(s: string): string {
    return s === 'active'
      ? 'status-active'
      : s === 'upcoming'
        ? 'status-upcoming'
        : 'status-completed';
  }
  auditClass(s?: string): string {
    return s === 'clean' ? 'audit-clean' : s === 'flagged' ? 'audit-flagged' : 'audit-pending';
  }
  checkIcon(s: 'ok' | 'warning' | 'error'): string {
    return s === 'ok' ? '✅' : s === 'warning' ? '⚠️' : '❌';
  }
}
