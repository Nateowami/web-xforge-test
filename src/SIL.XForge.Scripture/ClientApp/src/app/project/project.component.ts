import { Component, DestroyRef, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Canon } from '@sillsdev/scripture';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { SFProjectUserConfig } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { lastValueFrom } from 'rxjs';
import { distinctUntilChanged, filter, first, map } from 'rxjs/operators';
import { DataLoadingComponent } from 'xforge-common/data-loading-component';
import { NoticeService } from 'xforge-common/notice.service';
import { isReadDeniedError } from 'xforge-common/realtime-remote-store';
import { UserService } from 'xforge-common/user.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { ResumeCheckingService } from '../checking/checking/resume-checking.service';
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
    noticeService: NoticeService,
    private destroyRef: DestroyRef
  ) {
    super(noticeService, 'ProjectComponent');
  }

  /** ProjectAuthGuard has already checked that the user is on the project and can read it. */
  ngOnInit(): void {
    this.route.params
      .pipe(
        map(params => params['projectId'] as string),
        distinctUntilChanged(),
        filter(projectId => projectId != null),
        quietTakeUntilDestroyed(this.destroyRef)
      )
      .subscribe(projectId => void this.navigateToProject(projectId));
  }

  /** Leaves a project page that would otherwise stay blank, without keeping it in the history. */
  private navigateToMyProjects(): void {
    void this.router.navigate(['/projects'], { replaceUrl: true });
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
        this.navigateToMyProjects();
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
      } else if (project.checkingConfig.checkingEnabled || !(this.userService.currentUserId in project.userRoles)) {
        this.navigateToMyProjects();
      }
      // Otherwise the user can only do community checking, which is disabled. AppComponent explains that for as long as
      // the project is active, so stay on this page.
    } catch (error) {
      if (!isReadDeniedError(error)) {
        throw error;
      }
      this.navigateToMyProjects();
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
