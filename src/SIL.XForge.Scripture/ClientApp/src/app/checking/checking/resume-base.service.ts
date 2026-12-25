import { DestroyRef, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Params, Router } from '@angular/router';
import { Canon } from '@sillsdev/scripture';
import { Json0OpBuilder } from 'realtime-server/lib/esm/common/utils/json0-op-builder';
import {
  getSFProjectUserConfigDocId,
  SFProjectUserConfig
} from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { BehaviorSubject, distinctUntilChanged, filter, map, merge, Observable, of, shareReplay } from 'rxjs';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { UserService } from 'xforge-common/user.service';
import { filterNullish, quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { SFProjectUserConfigDoc } from '../../core/models/sf-project-user-config-doc';
import { SFProjectService } from '../../core/sf-project.service';

/**
 * The base class for resuming the different workflows. Listens to changes in the URL and tracks the last viewed book,
 * chapter, and task in the user config. Each subclass records only the routes of its own task.
 */
@Injectable({ providedIn: 'root' })
export abstract class ResumeBaseService {
  abstract readonly resumeLink$: Observable<string[] | undefined>;

  /** The task, as it appears in the URL: /projects/:projectId/:task/:bookId/:chapter */
  protected abstract readonly task: 'checking' | 'translate';

  protected readonly projectUserConfigDoc$ = new BehaviorSubject<SFProjectUserConfigDoc | undefined>(undefined);
  private projectUserConfigDoc?: SFProjectUserConfigDoc;

  protected readonly currentParams$: Observable<Params> = merge(
    // Get initial route params on component init
    of(this.router.routerState.snapshot.root.firstChild),

    // Get params on subsequent navigation
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.router.routerState.snapshot.root.firstChild)
    )
  ).pipe(
    filterNullish(),
    distinctUntilChanged(
      (prev, curr) =>
        prev?.url.map(segment => segment.toString()).join('/') ===
        curr?.url.map(segment => segment.toString()).join('/')
    ),
    takeUntilDestroyed(this.destroyRef),
    shareReplay(1),
    map(route => route.params)
  );

  constructor(
    protected readonly router: Router,
    protected readonly userService: UserService,
    protected readonly activatedProjectService: ActivatedProjectService,
    protected readonly onlineStatusService: OnlineStatusService,
    protected readonly projectService: SFProjectService,
    protected readonly destroyRef: DestroyRef
  ) {
    this.activatedProjectService.projectId$
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(async projectId => {
        await this.updateProjectUserConfig(projectId);
      });

    this.currentParams$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(async params => {
      await this.recordLocation(params);
    });
  }

  private async updateProjectUserConfig(projectId: string | undefined): Promise<void> {
    this.projectUserConfigDoc = undefined;
    if (projectId != null) {
      this.projectUserConfigDoc = await this.projectService.getUserConfig(projectId, this.userService.currentUserId);
      this.projectUserConfigDoc$.next(this.projectUserConfigDoc);
    }
  }

  /**
   * Records the location of a route of this task, using submitLocation().
   * @param routeChapterNum The chapter in the route, or undefined if the route has only a book.
   */
  protected abstract recordBookRoute(
    configDoc: SFProjectUserConfigDoc,
    bookNum: number,
    routeChapterNum: number | undefined
  ): Promise<void>;

  protected async recordLocation(params: Params): Promise<void> {
    if (this.router.url.split('/')[3] !== this.task) return;

    const routeChapter: string | undefined = params['chapter'];
    const routeChapterNum: number | undefined = routeChapter != null ? Number.parseInt(routeChapter) : undefined;
    const routeBookId: string | undefined = params['bookId']?.toLowerCase();
    // Handle 'ALL' scope being passed as book param
    const routeBookNum: number | undefined =
      routeBookId != null && routeBookId !== 'all' ? Canon.bookIdToNumber(routeBookId) : undefined;

    const configDoc: SFProjectUserConfigDoc | undefined = this.projectUserConfigDoc$.value;
    // Just after a project change, the config doc is still the previous project's
    const isConfigForRoute: boolean =
      configDoc?.id === getSFProjectUserConfigDocId(params['projectId'], this.userService.currentUserId);

    if (routeBookNum && configDoc != null && isConfigForRoute) {
      await this.recordBookRoute(configDoc, routeBookNum, routeChapterNum);
    }
  }

  /**
   * Saves the location in the user config.
   * @param addToOp Adds anything else the task saves with the location, so that it is all in one op.
   */
  protected async submitLocation(
    configDoc: SFProjectUserConfigDoc,
    bookNum: number,
    chapterNum: number,
    addToOp?: (op: Json0OpBuilder<SFProjectUserConfig>) => void
  ): Promise<void> {
    const isNewLocation: boolean =
      configDoc.data?.selectedBookNum !== bookNum || configDoc.data?.selectedChapterNum !== chapterNum;
    await configDoc.submitJson0Op(op => {
      op.set<string>(puc => puc.selectedTask!, this.task);
      op.set(puc => puc.selectedBookNum!, bookNum);
      op.set(puc => puc.selectedChapterNum!, chapterNum);
      if (isNewLocation) {
        // The saved segment belongs to the previous location. Clear it so the editor does not select the segment with
        // the same name here. Leave the checksum, since clearing it makes the editor in the user's other sessions
        // reload and change chapter.
        op.set<string>(puc => puc.selectedSegment, '');
      }
      addToOp?.(op);
    });
  }
}
