import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { take } from 'rxjs/operators';
import { ElectionService, Candidate, Election, Application } from '../../../services/election';
import { AuthService } from '../../../services/auth';
import Swal from 'sweetalert2';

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

const POSITIONS: Record<string, string[]> = {
  ATLAS: [
    'President',
    'Vice President',
    'Secretary',
    'Treasurer',
    'Auditor',
    'PRO',
    'Business Manager',
    '1st Year Rep',
    '2nd Year Rep',
    '3rd Year Rep',
    'Sergeant-at-Arms',
  ],
  USG: ['President', 'Vice President', 'Secretary', 'Treasurer', 'Auditor', 'PRO'],
  STCM: ['President', 'Vice President', 'Secretary', 'Treasurer', 'Auditor', 'PRO'],
  AEMT: ['President', 'Vice President', 'Secretary', 'Treasurer', 'Auditor', 'PRO'],
};

const ORGANIZATIONS = Object.keys(POSITIONS);
const COURSES = ['BSIT', 'BSTCM', 'BSEMT', 'BSCS', 'BSEd', 'BSED', 'BSN', 'Other'];
const YEARS = ['1st Year', '2nd Year', '3rd Year', '4th Year'];

// ── Stable dedup key: one card per student per election ──────
function dedupKey(c: any): string | null {
  const studentId = c['studentId'] as string | undefined;
  const electionId = c['electionId'] as string | undefined;
  if (studentId && electionId) return `${electionId}__${studentId}`;
  return null; // manual candidates always pass through
}

// ── Sort candidates by POSITION_ORDER then name ──────────────
function sortByPosition<T extends { position: string; name: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const ai = POSITION_ORDER.indexOf(a.position);
    const bi = POSITION_ORDER.indexOf(b.position);
    // Unknown positions go to the end
    const aIdx = ai === -1 ? POSITION_ORDER.length : ai;
    const bIdx = bi === -1 ? POSITION_ORDER.length : bi;
    if (aIdx !== bIdx) return aIdx - bIdx;
    return a.name.localeCompare(b.name); // same position → sort by name
  });
}

@Component({
  selector: 'app-admin-candidates',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-candidates.html',
  styleUrls: ['./admin-candidates.scss'],
})
export class AdminCandidates implements OnInit, OnDestroy {
  activeTab: 'candidates' | 'applications' = 'candidates';
  candidates: (Candidate & { electionId?: string; organization?: string })[] = [];
  elections: Election[] = [];
  loading = false;
  applications: Application[] = [];
  loadingApps = false;

  appFilter: 'all' | 'pending' | 'approved' | 'rejected' = 'pending';
  filterStatus: 'all' | 'pending' | 'approved' | 'disqualified' = 'all';
  filterOrg = '';
  filterElection = '';
  searchText = '';

  showModal = false;
  saving = false;

  approvingId: string | null = null;
  rejectingId: string | null = null;
  archivingId: string | null = null;
  statusingId: string | null = null;

  form: {
    name: string;
    organization: string;
    position: string;
    electionId: string;
    party: string;
    bio: string;
    course: string;
    year: string;
    status: 'pending' | 'approved' | 'disqualified';
    votes: number;
  } = this.emptyForm();

  selectedApplication: Application | null = null;
  showDetailModal = false;
  detailCandidate: (Candidate & { electionId?: string; organization?: string }) | null = null;

  readonly orgs = ORGANIZATIONS;
  readonly courses = COURSES;
  readonly years = YEARS;

  private candidateSub?: Subscription;
  private electionSub?: Subscription;
  private appSub?: Subscription;

  constructor(
    private svc: ElectionService,
    private auth: AuthService,
  ) {}

  ngOnInit(): void {
    this.auth.authReady$.pipe(take(1)).subscribe(() => {
      this.loading = true;
      this.loadingApps = true;
      this.electionSub = this.svc.getElections().subscribe((e) => {
        this.elections = e;
      });
      this.candidateSub = this.svc.getCandidates().subscribe((c) => {
        this.candidates = c as any[];
        this.loading = false;
      });
      this.appSub = this.svc.getApplications().subscribe((a) => {
        this.applications = a;
        this.loadingApps = false;
      });
    });
  }

  ngOnDestroy(): void {
    this.candidateSub?.unsubscribe();
    this.electionSub?.unsubscribe();
    this.appSub?.unsubscribe();
  }

  // ── Dedup: one card per student per election ──────────────────
  private dedupCandidates(
    list: (Candidate & { electionId?: string; organization?: string })[],
  ): typeof list {
    const seen = new Set<string>();
    return list.filter((c) => {
      const key = dedupKey(c);
      if (!key) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // ── Filtered + sorted views ───────────────────────────────────
  get filteredCandidates() {
    const deduped = this.dedupCandidates(this.candidates).filter((c) => {
      const matchStatus = this.filterStatus === 'all' || c.status === this.filterStatus;
      const matchOrg = !this.filterOrg || (c as any).organization === this.filterOrg;
      const matchElection = !this.filterElection || (c as any).electionId === this.filterElection;
      const q = this.searchText.toLowerCase();
      const matchSearch =
        !q || c.name.toLowerCase().includes(q) || c.position.toLowerCase().includes(q);
      return matchStatus && matchOrg && matchElection && matchSearch;
    });
    // Sort by POSITION_ORDER then name
    return sortByPosition(deduped);
  }

  get filteredApplications(): Application[] {
    return this.appFilter === 'all'
      ? this.applications
      : this.applications.filter((a) => a.status === this.appFilter);
  }

  // ── Stat counts (deduped, unfiltered) ─────────────────────────
  private get dedupedAll() {
    return this.dedupCandidates(this.candidates);
  }

  get totalCount() {
    return this.dedupedAll.length;
  }
  get approvedCount() {
    return this.dedupedAll.filter((c) => c.status === 'approved').length;
  }
  get pendingCount() {
    return this.dedupedAll.filter((c) => c.status === 'pending').length;
  }
  get disqualifiedCount() {
    return this.dedupedAll.filter((c) => c.status === 'disqualified').length;
  }
  get pendingAppCount() {
    return this.applications.filter((a) => a.status === 'pending').length;
  }

  // ── Helpers ───────────────────────────────────────────────────
  electionName(id: string): string {
    return this.elections.find((e) => e.id === id)?.name ?? '—';
  }
  electionNameById(id: string): string {
    return this.elections.find((e) => e.id === id)?.name ?? '—';
  }
  reqCount(reqs: any): number {
    if (!reqs) return 0;
    return Object.values(reqs).filter(Boolean).length;
  }
  initial(name: string): string {
    return name?.charAt(0)?.toUpperCase() ?? '?';
  }
  avatarBg(i: number): string {
    const colors = ['#6366f1', '#8b5cf6', '#ec4899', '#14b8a6', '#f59e0b', '#10b981'];
    return colors[i % colors.length];
  }
  statusClass(s?: string): string {
    return s === 'approved'
      ? 'badge-approved'
      : s === 'pending'
        ? 'badge-pending'
        : 'badge-disqualified';
  }
  appStatusClass(s?: string): string {
    return s === 'approved'
      ? 'badge-approved'
      : s === 'rejected'
        ? 'badge-disqualified'
        : 'badge-pending';
  }
  isPositionTaken(pos: string): boolean {
    return this.takenPositions.includes(pos);
  }

  get positionsForOrg(): string[] {
    return POSITIONS[this.form.organization] ?? [];
  }
  get availableElections(): Election[] {
    return this.elections.filter((e) => e.status === 'upcoming' || e.status === 'active');
  }
  get selectedElection(): Election | null {
    return this.elections.find((e) => e.id === this.form.electionId) ?? null;
  }
  get candidatesInSlot() {
    if (!this.form.electionId || !this.form.organization) return [];
    return this.candidates.filter(
      (c) =>
        (c as any).electionId === this.form.electionId &&
        (c as any).organization === this.form.organization,
    );
  }
  get takenPositions(): string[] {
    return this.candidatesInSlot.map((c) => c.position);
  }
  get positionConflict(): boolean {
    if (!this.form.position || !this.form.electionId || !this.form.organization) return false;
    return this.takenPositions.includes(this.form.position);
  }
  get conflictHolder(): string {
    if (!this.positionConflict) return '';
    return this.candidatesInSlot.find((c) => c.position === this.form.position)?.name ?? '';
  }
  get slotsFilled(): number {
    return this.candidatesInSlot.length;
  }
  get slotsTotal(): number {
    return this.positionsForOrg.length;
  }
  get approvedApplicants(): Application[] {
    if (!this.form.electionId) return [];
    return this.applications.filter(
      (a) => a.status === 'approved' && (a as any).electionId === this.form.electionId,
    );
  }

  onNameSelected(name: string): void {
    const app = this.applications.find(
      (a) =>
        a.name === name &&
        a.status === 'approved' &&
        (a as any).electionId === this.form.electionId,
    );
    if (!app) {
      this.selectedApplication = null;
      this.form = { ...this.emptyForm(), electionId: this.form.electionId, name: '' };
      return;
    }
    this.selectedApplication = app;
    this.form.organization = (app as any).organization ?? '';
    this.form.position = app.position ?? '';
    this.form.course = (app as any).course ?? '';
    this.form.year = (app as any).year ?? '';
    this.form.party = (app as any).party ?? '';
    this.form.bio = (app as any).bio ?? '';
    this.form.electionId = (app as any).electionId ?? this.form.electionId;
  }

  openDetail(c: Candidate & { electionId?: string; organization?: string }): void {
    this.detailCandidate = c;
    this.showDetailModal = true;
  }
  closeDetail(): void {
    this.showDetailModal = false;
    this.detailCandidate = null;
  }

  openAdd(): void {
    if (this.availableElections.length === 0) {
      Swal.fire({
        icon: 'warning',
        title: 'No Active Elections',
        text: 'There are no upcoming or active elections.',
      });
      return;
    }
    this.form = this.emptyForm();
    this.selectedApplication = null;
    this.showModal = true;
  }
  closeModal(): void {
    if (this.saving) return;
    this.selectedApplication = null;
    this.showModal = false;
  }
  emptyForm() {
    return {
      name: '',
      organization: '',
      position: '',
      electionId: '',
      party: '',
      bio: '',
      course: '',
      year: '',
      status: 'approved' as const,
      votes: 0,
    };
  }
  onElectionChange(): void {
    this.selectedApplication = null;
    this.form = { ...this.emptyForm(), electionId: this.form.electionId };
  }

  // ── Save ──────────────────────────────────────────────────────
  save(): void {
    if (this.saving) return;
    if (!this.form.name.trim()) {
      Swal.fire('Missing field', 'Full Name is required.', 'warning');
      return;
    }
    if (!this.form.organization || !this.form.position) {
      Swal.fire('Missing field', 'Please select an approved candidate first.', 'warning');
      return;
    }
    if (!this.form.electionId) {
      Swal.fire('Missing field', 'Please select an Election.', 'warning');
      return;
    }

    const chosenElection = this.elections.find((e) => e.id === this.form.electionId);
    if (!chosenElection || chosenElection.status === 'completed') {
      Swal.fire({
        icon: 'error',
        title: 'Election Already Completed',
        text: 'Candidates can only be registered for upcoming or active elections.',
      });
      return;
    }

    if (this.selectedApplication) {
      const appElectionId = (this.selectedApplication as any).electionId ?? '';
      if (appElectionId && appElectionId !== this.form.electionId) {
        Swal.fire({
          icon: 'error',
          title: 'Election Mismatch',
          text: `${this.form.name} applied for "${this.electionName(appElectionId)}", not the selected election.`,
        });
        return;
      }
    }
    if (this.positionConflict) {
      Swal.fire({
        icon: 'warning',
        title: 'Position already filled',
        text: `${this.form.position} is already assigned to ${this.conflictHolder}.`,
      });
      return;
    }

    this.saving = true;

    const doWrite = this.selectedApplication
      ? this.svc.addCandidateFromApplication(this.selectedApplication, {
          photo: (this.selectedApplication as any).photoUrl || this.selectedApplication.photo || '',
        })
      : this.svc.addCandidate({
          name: this.form.name.trim(),
          position: this.form.position,
          party: this.form.party.trim(),
          photo: '',
          votes: 0,
          bio: this.form.bio.trim(),
          course: this.form.course,
          year: this.form.year,
          status: 'approved',
          organization: this.form.organization,
          electionId: this.form.electionId,
          applicationId: '',
        } as any);

    doWrite.subscribe({
      next: () => {
        this.svc
          .addAuditLog({
            action: 'CANDIDATE_REGISTERED',
            performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
            details: `Registered ${this.form.name.trim()} as ${this.form.position}`,
            createdAt: new Date().toISOString(),
          })
          .subscribe();
        this.saving = false;
        this.closeModal();
        Swal.fire({
          icon: 'success',
          title: 'Candidate Registered!',
          html: `<b>${this.form.name.trim()}</b> added as <b>${this.form.position}</b>`,
          timer: 1800,
          showConfirmButton: false,
        });
      },
      error: (err) => {
        this.saving = false;
        Swal.fire({ icon: 'error', title: 'Error', text: err.message });
      },
    });
  }

  // ── Status change ─────────────────────────────────────────────
  setStatus(
    c: Candidate & { electionId?: string; organization?: string },
    status: 'approved' | 'disqualified',
  ): void {
    if (this.statusingId === c.id) return;
    const label = status === 'approved' ? 'Approve' : 'Disqualify';
    Swal.fire({
      title: `${label} candidate?`,
      text: c.name,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: status === 'approved' ? '#22c55e' : '#ef4444',
      confirmButtonText: label,
    }).then((r) => {
      if (!r.isConfirmed) return;
      this.statusingId = c.id;
      this.svc.updateCandidate({ ...c, status } as Candidate).subscribe({
        next: () => {
          this.svc
            .addAuditLog({
              action: `CANDIDATE_${status.toUpperCase()}`,
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `${label}d candidate ${c.name} (${c.position})`,
              targetId: c.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();
          this.statusingId = null;
          Swal.fire({ icon: 'success', title: `${label}d!`, timer: 900, showConfirmButton: false });
        },
        error: () => {
          this.statusingId = null;
        },
      });
    });
  }

  // ── Archive ───────────────────────────────────────────────────
  archive(c: Candidate): void {
    if (this.archivingId === c.id) return;
    Swal.fire({
      title: 'Archive candidate?',
      text: `${c.name} will be archived.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#f59e0b',
      confirmButtonText: 'Archive',
    }).then((r) => {
      if (!r.isConfirmed) return;
      this.archivingId = c.id;
      this.svc.deleteCandidate(c.id).subscribe({
        next: () => {
          this.svc
            .addAuditLog({
              action: 'CANDIDATE_ARCHIVED',
              performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
              details: `Archived candidate ${c.name} (${c.position})`,
              targetId: c.id,
              createdAt: new Date().toISOString(),
            })
            .subscribe();
          this.archivingId = null;
          Swal.fire({ icon: 'success', title: 'Archived', timer: 1000, showConfirmButton: false });
        },
        error: () => {
          this.archivingId = null;
        },
      });
    });
  }

  // ── Approve Application ───────────────────────────────────────
  approveApplication(app: Application): void {
    if (this.approvingId === app.id) return;

    const elec = this.elections.find((e) => e.id === (app as any).electionId);
    if (elec && elec.status === 'completed') {
      Swal.fire({
        icon: 'error',
        title: 'Election Already Completed',
        text: 'Cannot approve candidates for a completed election.',
      });
      return;
    }

    Swal.fire({
      title: 'Approve application?',
      html: `<b>${app.name}</b> for <b>${app.position}</b>`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#22c55e',
      confirmButtonText: 'Approve',
    }).then((r) => {
      if (!r.isConfirmed) return;
      this.approvingId = app.id;
      this.svc.updateApplication({ ...app, status: 'approved' }).subscribe({
        next: () => {
          const resolvedPhoto = (app as any).photoUrl || app.photo || '';
          this.svc.addCandidateFromApplication(app, { photo: resolvedPhoto }).subscribe({
            next: () => {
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
              this.svc
                .addAuditLog({
                  action: 'CANDIDATE_APPROVED',
                  performedBy: this.auth.getCurrentUser()?.name ?? 'Admin',
                  details: `Approved ${app.name} for ${app.position} — candidate doc upserted`,
                  targetId: app.id,
                  createdAt: new Date().toISOString(),
                })
                .subscribe();
              this.approvingId = null;
              Swal.fire({
                icon: 'success',
                title: 'Approved!',
                text: `${app.name} is now on the ballot.`,
                timer: 1500,
                showConfirmButton: false,
              });
            },
            error: () => {
              this.approvingId = null;
            },
          });
        },
        error: () => {
          this.approvingId = null;
        },
      });
    });
  }

  // ── Reject Application ────────────────────────────────────────
  rejectApplication(app: Application): void {
    if (this.rejectingId === app.id) return;
    Swal.fire({
      title: 'Disqualify application?',
      html: `<b>${app.name}</b> for <b>${app.position}</b>`,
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
          Swal.fire({ icon: 'info', title: 'Disqualified', timer: 1000, showConfirmButton: false });
        },
        error: () => {
          this.rejectingId = null;
        },
      });
    });
  }
}
