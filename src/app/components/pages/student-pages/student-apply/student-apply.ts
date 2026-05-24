import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';

import { ElectionService, Election, Application } from '../../../../services/election';
import { AuthService } from '../../../../services/auth';

import Swal from 'sweetalert2';

@Component({
  selector: 'app-student-apply',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './student-apply.html',
  styleUrls: ['./student-apply.scss'],
})
export class StudentApply implements OnInit, OnDestroy {
  Math = Math;

  currentStep = 1;
  submittedData: any = null;
  submitting = false;

  elections: Election[] = [];
  activeElection: Election | null = null;
  existingApplication: Application | null = null;

  resolvedElectionName = '';

  liveApplicationStatus: 'pending' | 'approved' | 'rejected' = 'pending';

  private appStatusSub: Subscription | null = null;
  private notifSub: Subscription | null = null;

  parties: string[] = [
    'UNITY',
    'PROGRESSIVE ALLIANCE',
    'STUDENT FIRST',
    'LEADERSHIP PARTY',
    'INDEPENDENT',
  ];

  courses: string[] = ['BSIT', 'TCM', 'EMT'];

  positions: string[] = [
    'President',
    'Vice President',
    'Secretary',
    'Treasurer',
    'Auditor',
    'PRO / PIO',
    'Senator',
  ];

  years: number[] = [1, 2, 3];

  form: any = this.blankForm();
  photoPreview: string | null = null;

  constructor(
    private svc: ElectionService,
    private auth: AuthService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.svc.getElections().subscribe((elections) => {
      // ── FIX: only UPCOMING elections can accept applications.
      // Active elections are already running — candidacy is closed.
      this.elections = elections.filter((e) => e.status === 'upcoming');
      this.activeElection = this.elections[0] || null;

      this.checkExistingApplication();
    });
  }

  ngOnDestroy(): void {
    this.appStatusSub?.unsubscribe();
    this.notifSub?.unsubscribe();
  }

  private checkExistingApplication(): void {
    const user = this.auth.getCurrentUser();
    if (!user) return;

    const lookupId = (user as any).studentId || user.id;

    this.appStatusSub = this.svc.getApplicationByStudentIdLive(lookupId).subscribe((apps) => {
      if (!apps || apps.length === 0) {
        this.existingApplication = null;
        return;
      }

      const app = apps[0];
      this.existingApplication = app;

      const electionId = (app as any).electionId || '';
      // Look up in all elections (not just upcoming) so the name resolves correctly
      // even if the election has since gone active/completed
      const electionName = this.elections.find((e) => e.id === electionId)?.name || electionId;

      this.resolvedElectionName = electionName;
      this.liveApplicationStatus = app.status as any;

      this.submittedData = {
        name: app.name,
        position: app.position,
        party: app.party,
        course: app.course,
        year: app.year,
        electionId,
        electionName,
        reqCount: this.countReqs(app.requirements),
      };

      this.currentStep = 4;
    });

    this.notifSub = this.svc.getNotificationsByStudentId(lookupId).subscribe((notifs) => {
      if (!notifs || notifs.length === 0) return;

      const unseen = notifs.filter((n: any) => !n.seen);

      unseen.forEach((n: any) => {
        if (n.type === 'approved') {
          this.liveApplicationStatus = 'approved';
          Swal.fire({
            icon: 'success',
            title: '✅ Application Approved!',
            text:
              n.message || 'Your application has been approved. You are now an official candidate!',
            confirmButtonColor: '#4f46e5',
          });
          this.svc.markNotificationSeen(n.id).subscribe();
        }

        if (n.type === 'disqualified' || n.type === 'rejected') {
          this.liveApplicationStatus = 'rejected';
          Swal.fire({
            icon: 'warning',
            title: '❌ Application Disqualified',
            text: n.message || 'Your application has been disqualified.',
            confirmButtonColor: '#ef4444',
          });
          this.svc.markNotificationSeen(n.id).subscribe();
        }
      });
    });
  }

  onElectionChange(): void {
    const user = this.auth.getCurrentUser();
    if (!user || !this.form.electionId) return;

    const lookupId = (user as any).studentId || user.id;

    this.svc.getApplicationByStudentId(lookupId).subscribe((apps) => {
      const match = apps.find((a: any) => a.electionId === this.form.electionId);
      this.existingApplication = match || null;

      if (this.existingApplication) {
        const app = this.existingApplication!;
        const electionId = this.form.electionId;
        const electionName = this.elections.find((e) => e.id === electionId)?.name || electionId;

        this.resolvedElectionName = electionName;
        this.liveApplicationStatus = app.status as any;

        this.submittedData = {
          name: app.name,
          position: app.position,
          party: app.party,
          course: app.course,
          year: app.year,
          electionId,
          electionName,
          reqCount: this.countReqs(app.requirements),
        };

        this.currentStep = 4;
      }
    });
  }

  get selectedElectionName(): string {
    return this.elections.find((e) => e.id === this.form.electionId)?.name || '';
  }

  onPhotoSelected(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    if (file.size > 5 * 1024 * 1024) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      this.photoPreview = e.target?.result as string;
      this.form.photoUrl = this.photoPreview;
    };
    reader.readAsDataURL(file);
  }

  removePhoto(): void {
    this.photoPreview = null;
    this.form.photoUrl = '';
  }

  blankForm() {
    return {
      name: '',
      party: null,
      position: null,
      course: null,
      year: null,
      bio: '',
      age: null as number | null,
      photoUrl: '',
      electionId: '',
      status: 'pending',
      requirements: {
        enrollment: false,
        goodMoral: false,
        residency: false,
        coc: false,
        noViolations: false,
        noFailingGrades: false,
      },
    };
  }

  getInitial(name: string): string {
    return name ? name.charAt(0).toUpperCase() : '';
  }

  reqCount(): number {
    return Object.values(this.form.requirements).filter(Boolean).length;
  }

  countReqs(reqs: any): number {
    if (!reqs) return 0;
    return Object.values(reqs).filter(Boolean).length;
  }

  nextStep(): void {
    if (this.currentStep < 3) this.currentStep++;
  }

  prevStep(): void {
    if (this.currentStep > 1) this.currentStep--;
  }

  goToDashboard(): void {
    this.router.navigate(['/student/dashboard']);
  }

  trackApplication(): void {
    const statusLabel =
      this.liveApplicationStatus === 'approved'
        ? '✅ Approved — You are now an official candidate!'
        : this.liveApplicationStatus === 'rejected'
          ? '❌ Disqualified — Your application was not approved.'
          : '⏳ Pending Review — The Election Committee is reviewing your application.';

    Swal.fire({
      icon:
        this.liveApplicationStatus === 'approved'
          ? 'success'
          : this.liveApplicationStatus === 'rejected'
            ? 'error'
            : 'info',
      title: 'Application Status',
      html: `
        <div style="text-align:left">
          <p><strong>Status:</strong> ${statusLabel}</p>
          <br>
          <p>You will receive updates through the portal once your application has been reviewed.</p>
        </div>
      `,
      confirmButtonText: 'Okay',
      confirmButtonColor: '#4f46e5',
    });
  }

  submitApplication(): void {
    if (!this.form.electionId) {
      Swal.fire({ icon: 'warning', title: 'Please select an election to apply for.' });
      return;
    }
    if (!this.form.name || !this.form.position || !this.form.course) {
      Swal.fire({ icon: 'warning', title: 'Please fill in all required fields.' });
      return;
    }

    // ── Guard: double-check selected election is still upcoming ──
    const selectedElection = this.elections.find((e) => e.id === this.form.electionId);
    if (!selectedElection || selectedElection.status !== 'upcoming') {
      Swal.fire({
        icon: 'error',
        title: 'Applications Closed',
        text: 'This election is no longer accepting applications. Only upcoming elections are open for candidacy.',
        confirmButtonColor: '#ef4444',
      });
      return;
    }

    const user = this.auth.getCurrentUser();
    if (!user) {
      Swal.fire({ icon: 'error', title: 'You must be logged in to apply.' });
      return;
    }

    if (this.existingApplication) {
      Swal.fire({
        icon: 'info',
        title: 'Already Applied',
        text: 'You have already submitted an application for this election.',
      });
      this.currentStep = 4;
      return;
    }

    this.submitting = true;
    this._doSubmit(user);
  }

  private _doSubmit(user: any): void {
    const studentId = (user as any).studentId || user.id;
    const electionName = this.selectedElectionName;

    const application: Omit<Application, 'id'> = {
      studentId,
      studentName: user.name,
      name: this.form.name,
      course: this.form.course,
      year: this.form.year || '',
      position: this.form.position,
      party: this.form.party || 'Independent',
      bio: this.form.bio || '',
      awards: '',
      photo: '',
      supportingDoc: '',
      status: 'pending',
      submittedAt: new Date().toISOString(),
      electionId: this.form.electionId || this.activeElection?.id || '',
      requirements: this.form.requirements,
      age: this.form.age || null,
      photoUrl: this.form.photoUrl || '',
    };

    this.svc.submitApplication(application).subscribe({
      next: () => {
        this.submitting = false;
        this.resolvedElectionName = electionName;
        this.liveApplicationStatus = 'pending';

        this.submittedData = {
          name: this.form.name,
          position: this.form.position,
          party: this.form.party || 'Independent',
          course: this.form.course,
          year: this.form.year,
          electionId: this.form.electionId,
          electionName,
          reqCount: this.reqCount(),
        };

        this.svc
          .addNotification({
            role: 'student',
            studentId,
            type: 'submitted',
            title: '📋 Application Submitted',
            message: `Your application for ${this.form.position} in "${electionName}" is now under review by ELECOM.`,
            createdAt: new Date().toISOString(),
            seen: false,
          })
          .subscribe();

        Swal.fire({
          icon: 'success',
          title: 'Application Submitted!',
          text: 'Your candidacy is now under review.',
          timer: 1500,
          showConfirmButton: false,
        });

        this.currentStep = 4;
      },
      error: (err) => {
        this.submitting = false;
        console.error('Submit error:', err);
        Swal.fire({ icon: 'error', title: 'Failed to submit. Please try again.' });
      },
    });
  }
}
