import { Component, DestroyRef, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Canon } from '@sillsdev/scripture';
import { User } from 'realtime-server/lib/esm/common/models/user';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { SFProjectUserConfig } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { from, lastValueFrom, Observable } from 'rxjs';
import { distinctUntilChanged, filter, first, map, switchMap, tap, timeout } from 'rxjs/operators';
import { DataLoadingComponent } from 'xforge-common/data-loading-component';
import { UserDoc } from 'xforge-common/models/user-doc';
import { NoticeService } from 'xforge-common/notice.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { UserService } from 'xforge-common/user.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { environment } from '../../environments/environment';
import { ResumeCheckingService } from '../checking/checking/resume-checking.service';
import { PermissionsService } from '../core/permissions.service';
import { SFProjectService } from '../core/sf-project.service';
import { PageNotFoundComponent } from '../shared/page-not-found/page-not-found.component';
type TaskType = 'translate' | 'checking';

export const USER_DOC_FETCH_TIMEOUT_MS = 5000;

@Component({
  selector: 'app-projects',
  templateUrl: './project.component.html',
  styleUrls: ['./project.component.scss'],
  imports: [PageNotFoundComponent]
})
export class ProjectComponent extends DataLoadingComponent implements OnInit {
  projectNotFound: boolean = false;

  constructor(
    private readonly route: ActivatedRoute,
    private readonly projectService: SFProjectService,
    private readonly router: Router,
    private readonly userService: UserService,
    private readonly permissions: PermissionsService,
    private readonly resumeCheckingService: ResumeCheckingService,
    private readonly onlineStatusService: OnlineStatusService,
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
        // Fetching the user doc during a check can bring in remote changes that trigger another check. To navigate to
        // the project only once, drop superseded checks and ignore repeated results.
        switchMap(projectId =>
          from(this.isProjectFound(userDoc, projectId)).pipe(map(found => ({ projectId, found })))
        ),
        // Before ignoring repeated results, since a repeated check also shows the loading bar. If the project is found,
        // navigateToProject() finishes loading.
        tap(({ found }) => {
          if (!found) this.loadingFinished();
        }),
        distinctUntilChanged((a, b) => a.projectId === b.projectId && a.found === b.found),
        quietTakeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ projectId, found }) => {
        this.projectNotFound = !found;
        if (found) {
          void this.navigateToProject(projectId);
        }
      });
  }

  private async isProjectFound(userDoc: UserDoc, projectId: string): Promise<boolean> {
    // The user doc can lag behind the server just after the user was added to the project (e.g. when joining with a
    // share link), so bring it up to date before deciding that the project does not exist
    if (!this.isUserOnProject(userDoc.data, projectId) && this.onlineStatusService.isOnline) {
      this.loadingStarted();
      try {
        // Don't wait indefinitely if the connection has stalled. Ops the fetch brings in later still trigger a recheck.
        await lastValueFrom(from(userDoc.onlineFetch()).pipe(timeout(USER_DOC_FETCH_TIMEOUT_MS)), {
          defaultValue: undefined
        });
      } catch {
        // Decide using the local copy of the user doc
      }
    }
    return this.isUserOnProject(userDoc.data, projectId);
  }

  private isUserOnProject(user: User | undefined, projectId: string): boolean {
    return user?.sites[environment.siteId]?.projects?.includes(projectId) ?? false;
  }

  private async navigateToProject(projectId: string): Promise<void> {
    this.loadingStarted();

    try {
      const [projectUserConfigDoc, projectDoc] = await Promise.all([
        this.projectService.getUserConfig(projectId, this.userService.currentUserId),
        this.projectService.getProfile(projectId)
      ]);

      const projectUserConfig = projectUserConfigDoc.data;
      const project = projectDoc.data;

      if (project == null || projectUserConfig == null) {
        return;
      }

      const selectedTask = projectUserConfig.selectedTask;
      const isTranslateAccessible = this.permissions.canAccessTranslate(projectDoc);
      const isCheckingAccessible = this.permissions.canAccessCommunityChecking(projectDoc);

      const tasks: { task: TaskType; accessible: boolean }[] = [
        // first listed task will be treated as default
        { task: 'translate', accessible: isTranslateAccessible },
        { task: 'checking', accessible: isCheckingAccessible }
      ];
      const task =
        tasks.find(t => t.task === selectedTask && t.accessible)?.task ?? tasks.find(t => t.accessible)?.task;

      if (task === 'translate') {
        this.navigateToTranslate(projectId, project, projectUserConfig);
      } else if (task === 'checking') {
        await this.navigateToChecking(projectId);
      }
    } finally {
      this.loadingFinished();
    }
  }

  private navigateToTranslate(
    projectId: string,
    project: SFProjectProfile,
    projectUserConfig: SFProjectUserConfig,
    task: TaskType = 'translate'
  ): void {
    const routePath = ['projects', projectId, task];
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

    void this.router.navigate(routePath, { replaceUrl: true });
  }

  private async navigateToChecking(projectId: string, task: TaskType = 'checking'): Promise<void> {
    const defaultCheckingLink: string[] = ['/projects', projectId, task];
    const link = await lastValueFrom(this.resumeCheckingService.resumeLink$.pipe(first()));

    void this.router.navigate(link ?? defaultCheckingLink, { replaceUrl: true });
  }
}
