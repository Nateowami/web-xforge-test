import { Component, DestroyRef, ErrorHandler, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Canon } from '@sillsdev/scripture';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { SFProjectUserConfig } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { defer, EMPTY, Observable, of } from 'rxjs';
import { catchError, distinctUntilChanged, filter, finalize, first, map, startWith, switchMap } from 'rxjs/operators';
import { DataLoadingComponent } from 'xforge-common/data-loading-component';
import { NoticeService } from 'xforge-common/notice.service';
import { UserService } from 'xforge-common/user.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { environment } from '../../environments/environment';
import { ResumeCheckingService } from '../checking/checking/resume-checking.service';
import { SFProjectProfileDoc } from '../core/models/sf-project-profile-doc';
import { PermissionsService } from '../core/permissions.service';
import { SFProjectService } from '../core/sf-project.service';
type TaskType = 'translate' | 'checking';

@Component({
  selector: 'app-projects',
  templateUrl: './project.component.html',
  styleUrls: ['./project.component.scss']
})
export class ProjectComponent extends DataLoadingComponent implements OnInit {
  constructor(
    private readonly route: ActivatedRoute,
    private readonly projectService: SFProjectService,
    private readonly router: Router,
    private readonly userService: UserService,
    private readonly permissions: PermissionsService,
    private readonly resumeCheckingService: ResumeCheckingService,
    private readonly errorHandler: ErrorHandler,
    noticeService: NoticeService,
    private destroyRef: DestroyRef
  ) {
    super(noticeService, 'ProjectComponent');
  }

  async ngOnInit(): Promise<void> {
    // Redirect old sharing links
    if ((this.route.snapshot.queryParams['sharing'] as string) === 'true') {
      const shareKey = this.route.snapshot.queryParams['shareKey'] as string;
      void this.router.navigateByUrl(`/join/${shareKey}`, { replaceUrl: true });
      return;
    }
    const projectId$ = this.route.params.pipe(
      map(params => params['projectId'] as string),
      distinctUntilChanged(),
      filter(projectId => projectId != null)
    );

    // Can only navigate to the project if the user is on the project
    // Race condition can occur with the user doc sites so listen to remote changes
    const userDoc = await this.userService.getCurrentUser();
    const navigateToProject$: Observable<string> = new Observable(subscriber => {
      let projectId: string | undefined;
      projectId$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(id => {
        projectId = id;
        subscriber.next(projectId);
      });
      userDoc.remoteChanges$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(() => {
        subscriber.next(projectId ?? '');
      });
    });

    navigateToProject$
      .pipe(
        // switchMap drops the previous attempt (including one still waiting for the project to change) whenever the
        // route project or user doc changes, so only the latest attempt can navigate. The membership check is inside
        // the switch so that switching to a project the user is not (yet) on still cancels the previous attempt.
        switchMap(projectId =>
          userDoc.data?.sites[environment.siteId].projects?.includes(projectId) === true
            ? this.projectRoute$(projectId)
            : EMPTY
        ),
        quietTakeUntilDestroyed(this.destroyRef)
      )
      .subscribe(route => void this.router.navigate(route, { replaceUrl: true }));
  }

  /** Emits the route to open the project at, once there is a part of the project that the user can access. */
  private projectRoute$(projectId: string): Observable<string[]> {
    return defer(() => {
      this.loadingStarted();
      return Promise.all([
        this.projectService.getUserConfig(projectId, this.userService.currentUserId),
        this.projectService.getProfile(projectId)
      ]);
    }).pipe(
      finalize(() => this.loadingFinished()),
      switchMap(([projectUserConfigDoc, projectDoc]) =>
        // Nothing may be accessible right now (e.g. a community checker while checking is disabled), so decide again
        // whenever the project changes (e.g. checking is re-enabled).
        projectDoc.remoteChanges$.pipe(
          startWith(undefined),
          map(() => this.resolveTask(projectDoc, projectUserConfigDoc.data)),
          filter(task => task != null),
          first()
        )
      ),
      switchMap(({ task, project, projectUserConfig }) =>
        task === 'translate'
          ? of(this.translateRoute(projectId, project, projectUserConfig))
          : this.resumeCheckingService.resumeLink$.pipe(
              first(),
              map(link => link ?? ['/projects', projectId, 'checking'])
            )
      ),
      // Report a failed attempt without ending the outer pipeline, so a later route or user doc change can still retry.
      catchError(error => {
        this.errorHandler.handleError(error);
        return EMPTY;
      })
    );
  }

  private resolveTask(
    projectDoc: SFProjectProfileDoc,
    projectUserConfig: SFProjectUserConfig | undefined
  ): { task: TaskType; project: SFProjectProfile; projectUserConfig: SFProjectUserConfig } | undefined {
    const project = projectDoc.data;
    if (project == null || projectUserConfig == null) {
      return undefined;
    }

    const tasks: { task: TaskType; accessible: boolean }[] = [
      // first listed task will be treated as default
      { task: 'translate', accessible: this.permissions.canAccessTranslate(projectDoc) },
      { task: 'checking', accessible: this.permissions.canAccessCommunityChecking(projectDoc) }
    ];
    const task =
      tasks.find(t => t.task === projectUserConfig.selectedTask && t.accessible)?.task ??
      tasks.find(t => t.accessible)?.task;
    return task == null ? undefined : { task, project, projectUserConfig };
  }

  private translateRoute(
    projectId: string,
    project: SFProjectProfile,
    projectUserConfig: SFProjectUserConfig
  ): string[] {
    const routePath = ['projects', projectId, 'translate'];
    let bookNum: number | undefined = projectUserConfig.selectedBookNum;
    if (bookNum == null || !project.texts.some(t => t.bookNum === bookNum)) {
      bookNum = project.texts.slice().sort((a, b) => a.bookNum - b.bookNum)[0]?.bookNum;
    }

    if (bookNum != null) {
      routePath.push(Canon.bookNumberToId(bookNum));

      const bookInfo = project.texts.find(t => t.bookNum === bookNum);
      const chapterNum: number | undefined = projectUserConfig.selectedChapterNum ?? bookInfo?.chapters[0]?.number;
      const chapterExists = chapterNum != null && bookInfo?.chapters.some(c => c.number === chapterNum);

      if (chapterNum != null && chapterExists) {
        routePath.push(chapterNum.toString());
      }
    }

    return routePath;
  }
}
